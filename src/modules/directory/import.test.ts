import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import { importDirectoryManifest, importDirectoryManifestInTransaction } from "./import";
import { directoryManifestSchema, type DirectoryManifest } from "./import-schema";
import { selectCurrentFounderStartup } from "./facts";

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-directory-import-")) {
    throw new Error("Run this suite with npm run test:directory-import to use its isolated database.");
  }
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

function makeManifest(suffix: string, founderNames = ["Synthetic Founder"]): DirectoryManifest {
  const accessedAt = "2026-12-01T10:00:00Z";
  const sources = [
    {
      ref: `source-startup-${suffix}`,
      sourceType: "COMPANY_WEBSITE" as const,
      title: `Synthetic company page ${suffix}`,
      url: `https://reachpilot-fixture-${suffix}.com/about`,
      accessedAt,
    },
    {
      ref: `source-founder-${suffix}`,
      sourceType: "OFFICIAL_FOUNDER_BIO" as const,
      title: `Synthetic founder page ${suffix}`,
      url: `https://founder-fixture-${suffix}.org/team`,
      accessedAt,
    },
  ];
  const evidence = [
    {
      ref: `evidence-name-${suffix}`,
      sourceRef: `source-startup-${suffix}`,
      excerpt: `Synthetic evidence names Test Company ${suffix}.`,
      locator: "About section",
    },
    {
      ref: `evidence-website-${suffix}`,
      sourceRef: `source-startup-${suffix}`,
      excerpt: `Synthetic evidence lists https://reachpilot-fixture-${suffix}.com.`,
      locator: "Contact section",
    },
    {
      ref: `evidence-country-${suffix}`,
      sourceRef: `source-startup-${suffix}`,
      excerpt: "Synthetic evidence places the test company in India.",
      locator: "Company details",
    },
    {
      ref: `evidence-hq-${suffix}`,
      sourceRef: `source-startup-${suffix}`,
      excerpt: "Synthetic evidence gives the test headquarters.",
      locator: "Company details",
    },
    ...founderNames.map((name, index) => ({
      ref: `evidence-founder-${suffix}-${index}`,
      sourceRef: `source-founder-${suffix}`,
      excerpt: `Synthetic evidence identifies ${name} as a founder.`,
      locator: `Team member ${index + 1}`,
    })),
    ...founderNames.map((name, index) => ({
      ref: `evidence-role-${suffix}-${index}`,
      sourceRef: `source-founder-${suffix}`,
      excerpt: `Synthetic evidence states ${name} is a co-founder of Test Company ${suffix}.`,
      locator: `Team member ${index + 1}`,
    })),
  ];
  const startups = [
    {
      ref: `startup-${suffix}`,
      name: `Test Company ${suffix}`,
      nameEvidenceRef: `evidence-name-${suffix}`,
      nameProvenance: { provenance: "SOURCE_STATED" as const },
      claims: [
        { key: "website" as const, value: `https://reachpilot-fixture-${suffix}.com`, evidenceRef: `evidence-website-${suffix}`, provenance: { provenance: "SOURCE_STATED" as const } },
        { key: "country" as const, value: "India", evidenceRef: `evidence-country-${suffix}`, provenance: { provenance: "SOURCE_STATED" as const } },
        { key: "headquarters" as const, value: "Synthetic City, India", evidenceRef: `evidence-hq-${suffix}`, provenance: { provenance: "SOURCE_STATED" as const } },
        { key: "sector" as const, value: "Synthetic software", evidenceRef: `evidence-hq-${suffix}`, provenance: { provenance: "SOURCE_STATED" as const } },
      ],
    },
  ];
  const founders = founderNames.map((name, index) => ({
    ref: `curator-founder-${suffix}-${index}`,
    name,
    nameEvidenceRef: `evidence-founder-${suffix}-${index}`,
    nameProvenance: { provenance: "SOURCE_STATED" as const },
  }));
  const founderStartups = founders.map((founder, index) => ({
    ref: `relationship-${suffix}-${index}`,
    founderRef: founder.ref,
    startupRef: `startup-${suffix}`,
    role: "Co-founder",
    evidenceRef: `evidence-role-${suffix}-${index}`,
  }));

  return { formatVersion: 2, sources, evidence, startups, founders, founderStartups };
}

describe("curated directory importer", () => {
  it("validates the approved provenance manifest without importing it", async () => {
    const manifestText = await readFile("research/directory/curated-approved.json", "utf8");
    const input: unknown = JSON.parse(manifestText);
    const validated = directoryManifestSchema.parse(input);

    expect(validated.formatVersion).toBe(2);
    expect(validated.startups.map((startup) => startup.ref)).toEqual([
      "st-razorpay",
      "st-inmobi",
      "st-betterplace",
    ]);
    expect(validated.founders).toHaveLength(4);
    expect(validated.founderStartups).toHaveLength(4);
    expect(validated.startups.flatMap((startup) => startup.claims).every((claim) => claim.provenance)).toBe(true);
    const inmobiCountry = validated.startups.find((startup) => startup.ref === "st-inmobi")!
      .claims.find((claim) => claim.key === "country")!;
    expect(inmobiCountry.provenance).toMatchObject({
      provenance: "NORMALIZED",
      derivationRule: "HQ_CITY_TO_COUNTRY_V1",
    });
    expect(validated.startups.some((startup) => startup.ref === "st-udaan")).toBe(false);
  });

  it("imports a sourced startup, founder, and relationship", async () => {
    const manifest = makeManifest("valid");
    const result = await importDirectoryManifest(manifest);

    expect(result.committed).toBe(true);
    expect(result.rejected).toEqual([]);
    expect(result.created.some((entry) => entry.type === "startup")).toBe(true);
    expect(result.created.some((entry) => entry.type === "founder")).toBe(true);
    expect(result.created.some((entry) => entry.type === "founderStartup")).toBe(true);
    const startup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company valid" } });
    const founder = await prisma.founder.findFirstOrThrow({ where: { name: "Synthetic Founder" } });
    const relation = await prisma.founderStartup.findFirstOrThrow({ where: { startupId: startup.id, founderId: founder.id } });
    expect(relation).toMatchObject({ role: "Co-founder", status: "CURRENT" });
    expect(await prisma.startupFact.count({ where: { startupId: startup.id, evidence: { is: { source: { is: { id: { not: "" } } } } } } })).toBeGreaterThan(0);
    expect(await prisma.startupFact.findFirstOrThrow({ where: { startupId: startup.id, key: "country" } }))
      .toMatchObject({ provenance: "SOURCE_STATED", curatorReviewedAt: null });
  });

  it("makes an exact repeated import idempotent", async () => {
    const manifest = makeManifest("repeat");
    const first = await importDirectoryManifest(manifest);
    const countsAfterFirst = {
      startup: await prisma.startup.count(),
      founder: await prisma.founder.count(),
      source: await prisma.source.count(),
      evidence: await prisma.evidence.count(),
      founderStartup: await prisma.founderStartup.count(),
      startupFact: await prisma.startupFact.count(),
    };
    const second = await importDirectoryManifest(manifest);

    expect(first.committed).toBe(true);
    expect(second.committed).toBe(true);
    expect(second.created).toEqual([]);
    expect(second.conflicted).toEqual([]);
    expect(second.skipped.length).toBeGreaterThan(0);
    expect({
      startup: await prisma.startup.count(),
      founder: await prisma.founder.count(),
      source: await prisma.source.count(),
      evidence: await prisma.evidence.count(),
      founderStartup: await prisma.founderStartup.count(),
      startupFact: await prisma.startupFact.count(),
    }).toEqual(countsAfterFirst);
  });

  it("does not deduplicate facts when derivation rule, note, or review timestamp changes", async () => {
    const manifest = makeManifest("provenance-metadata-revisions");
    const sector = manifest.startups[0].claims.find((claim) => claim.key === "sector")!;
    sector.provenance = {
      provenance: "NORMALIZED",
      derivationRule: "SYNTHETIC_SECTOR_RULE_V1",
      derivationNote: "Synthetic note for provenance deduplication regression coverage.",
    };

    expect((await importDirectoryManifest(manifest)).committed).toBe(true);
    const startup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company provenance-metadata-revisions" } });
    const countFacts = () => prisma.startupFact.count({ where: { startupId: startup.id, key: "sector" } });
    expect(await countFacts()).toBe(1);

    sector.provenance.derivationRule = "SYNTHETIC_SECTOR_RULE_V2";
    expect((await importDirectoryManifest(manifest)).committed).toBe(true);
    expect(await countFacts()).toBe(2);

    sector.provenance.derivationNote = "A revised synthetic explanation for this same normalized value.";
    expect((await importDirectoryManifest(manifest)).committed).toBe(true);
    expect(await countFacts()).toBe(3);

    sector.provenance.curatorReviewedAt = "2026-12-06T12:30:00+05:30";
    expect((await importDirectoryManifest(manifest)).committed).toBe(true);
    expect(await countFacts()).toBe(4);

    const exactRepeat = await importDirectoryManifest(manifest);
    expect(exactRepeat.committed).toBe(true);
    expect(exactRepeat.created.filter((entry) => entry.type === "startupFact" && entry.key === "sector")).toEqual([]);
    expect(await countFacts()).toBe(4);
  });

  it("rejects duplicate startup domains in one manifest before writing", async () => {
    const manifest = makeManifest("duplicate-domain");
    const duplicate = structuredClone(manifest.startups[0]);
    duplicate.ref = "startup-copy-duplicate-domain";
    duplicate.name = "A Different Test Company";
    manifest.startups.push(duplicate);
    const before = await prisma.startup.count();

    const result = await importDirectoryManifest(manifest);

    expect(result.committed).toBe(false);
    expect(result.rejected.some((entry) => entry.reason.includes("appears in more than one"))).toBe(true);
    expect(await prisma.startup.count()).toBe(before);
  });

  it("reuses an existing startup only when its website fact is SOURCE_STATED", async () => {
    const first = makeManifest("existing-domain");
    expect((await importDirectoryManifest(first)).committed).toBe(true);
    const existingStartup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company existing-domain" } });
    const existingWebsiteFact = await prisma.startupFact.findFirstOrThrow({
      where: { startupId: existingStartup.id, key: "website", status: "CURRENT" },
    });
    expect(existingWebsiteFact.provenance).toBe("SOURCE_STATED");
    const beforeCount = await prisma.startup.count();
    const repeat = makeManifest("new-name-same-domain");
    repeat.startups[0].claims.find((claim) => claim.key === "website")!.value =
      "https://reachpilot-fixture-existing-domain.com";

    const result = await importDirectoryManifest(repeat);

    expect(result.committed).toBe(true);
    expect(result.created.filter((entry) => entry.type === "startup")).toEqual([]);
    expect(await prisma.startup.count()).toBe(beforeCount);
    const names = await prisma.startupFact.findMany({
      where: { key: "name", startup: { is: { name: "Test Company existing-domain" } } },
    });
    expect(names.some((fact) => fact.status === "CONFLICTED" && fact.value === "Test Company new-name-same-domain")).toBe(true);
  });

  it("allows a curator-reviewed normalized website fact as an identity key", async () => {
    const original = makeManifest("reviewed-normalized-website");
    expect((await importDirectoryManifest(original)).committed).toBe(true);
    const startup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company reviewed-normalized-website" } });
    const websiteFact = await prisma.startupFact.findFirstOrThrow({
      where: { startupId: startup.id, key: "website", status: "CURRENT" },
    });
    await prisma.startupFact.update({
      where: { id: websiteFact.id },
      data: {
        provenance: "NORMALIZED",
        derivationRule: "SYNTHETIC_WEBSITE_RULE_V1",
        derivationNote: "Synthetic review fixture for identity resolution.",
        curatorReviewedAt: new Date("2026-12-06T12:30:00Z"),
      },
    });

    const repeat = makeManifest("reviewed-normalized-website-repeat");
    repeat.startups[0].claims.find((claim) => claim.key === "website")!.value =
      original.startups[0].claims.find((claim) => claim.key === "website")!.value;
    const beforeCount = await prisma.startup.count();
    const result = await importDirectoryManifest(repeat);

    expect(result.committed).toBe(true);
    expect(result.rejected).toEqual([]);
    expect(result.created.filter((entry) => entry.type === "startup")).toEqual([]);
    expect(await prisma.startup.count()).toBe(beforeCount);
  });

  it("requires manual identity resolution for a matching UNKNOWN website fact", async () => {
    const original = makeManifest("legacy-unknown-website");
    expect((await importDirectoryManifest(original)).committed).toBe(true);
    const startup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company legacy-unknown-website" } });
    const websiteFact = await prisma.startupFact.findFirstOrThrow({
      where: { startupId: startup.id, key: "website", status: "CURRENT" },
    });
    await prisma.startupFact.update({
      where: { id: websiteFact.id },
      data: { provenance: "UNKNOWN", derivationRule: null, derivationNote: null, curatorReviewedAt: null },
    });

    const ambiguous = makeManifest("legacy-unknown-website-collision");
    ambiguous.startups[0].claims.find((claim) => claim.key === "website")!.value =
      original.startups[0].claims.find((claim) => claim.key === "website")!.value;
    const beforeCount = await prisma.startup.count();
    const rejected = await importDirectoryManifest(ambiguous);

    expect(rejected.committed).toBe(false);
    expect(rejected.rejected.some((entry) => entry.reason.includes("unknown or unreviewed provenance"))).toBe(true);
    expect(await prisma.startup.count()).toBe(beforeCount);

    ambiguous.startups[0].existingId = startup.id;
    const manuallyResolved = await importDirectoryManifest(ambiguous);
    expect(manuallyResolved.committed).toBe(true);
    expect(manuallyResolved.created.filter((entry) => entry.type === "startup")).toEqual([]);
    expect(await prisma.startup.count()).toBe(beforeCount);
  });

  it("keeps same-name founders as distinct identities", async () => {
    const result = await importDirectoryManifest(makeManifest("name-collision", ["A. Example", "A. Example"]));

    expect(result.committed).toBe(true);
    const founders = await prisma.founder.findMany({ where: { name: "A. Example" } });
    expect(founders).toHaveLength(2);
    expect(founders[0].id).not.toBe(founders[1].id);
    expect(await prisma.founderStartup.count({ where: { founderId: { in: founders.map((founder) => founder.id) } } })).toBe(2);
  });

  it("rejects missing evidence and invalid references without writes", async () => {
    const missingEvidence = makeManifest("missing-evidence");
    missingEvidence.startups[0].claims[0].evidenceRef = "missing-ref";
    const before = await prisma.source.count();

    const result = await importDirectoryManifest(missingEvidence);

    expect(result.committed).toBe(false);
    expect(result.rejected.some((entry) => entry.path?.includes("evidenceRef"))).toBe(true);
    expect(await prisma.source.count()).toBe(before);

    const missingSource = makeManifest("missing-source");
    missingSource.evidence[0].sourceRef = "no-such-source";
    const invalid = await importDirectoryManifest(missingSource);
    expect(invalid.committed).toBe(false);
    expect(invalid.rejected.some((entry) => entry.path?.includes("sourceRef"))).toBe(true);
  });

  it("rejects missing provenance before creating any records", async () => {
    const manifest = makeManifest("missing-provenance");
    const claim = manifest.startups[0].claims[0] as unknown as Record<string, unknown>;
    delete claim.provenance;
    const beforeSources = await prisma.source.count();
    const beforeStartups = await prisma.startup.count();

    const result = await importDirectoryManifest(manifest);

    expect(result.committed).toBe(false);
    expect(result.rejected.some((entry) => entry.path?.includes("provenance"))).toBe(true);
    expect(await prisma.source.count()).toBe(beforeSources);
    expect(await prisma.startup.count()).toBe(beforeStartups);
  });

  it("rejects unknown explicit entity IDs before creating any sources", async () => {
    const manifest = makeManifest("unknown-entity-id");
    manifest.startups[0].existingId = "missing-startup-id";
    const before = await prisma.source.count();

    const result = await importDirectoryManifest(manifest);

    expect(result.committed).toBe(false);
    expect(result.rejected.some((entry) => entry.reason.includes("explicit startup ID does not exist"))).toBe(true);
    expect(await prisma.source.count()).toBe(before);
  });

  it("rejects unsupported fact keys, source types, contact fields, and email values", async () => {
    const unsupportedKey = makeManifest("bad-key");
    (unsupportedKey.startups[0].claims as unknown[]).push({ key: "valuation", value: "unknown", evidenceRef: "evidence-hq-bad-key" });
    expect((await importDirectoryManifest(unsupportedKey)).committed).toBe(false);

    const unsupportedSource = makeManifest("bad-source");
    (unsupportedSource.sources[0] as { sourceType: string }).sourceType = "SEARCH_SNIPPET";
    expect((await importDirectoryManifest(unsupportedSource)).committed).toBe(false);

    const contactPayload = makeManifest("no-email");
    (contactPayload.founders[0] as unknown as Record<string, unknown>).email = "person@example.org";
    expect((await importDirectoryManifest(contactPayload)).committed).toBe(false);
    const contactsPayload = makeManifest("no-contacts");
    (contactsPayload.founders[0] as unknown as Record<string, unknown>).contacts = [];
    expect((await importDirectoryManifest(contactsPayload)).committed).toBe(false);

    const emailClaim = makeManifest("email-value");
    emailClaim.startups[0].claims[3].value = "contact@example.org";
    expect((await importDirectoryManifest(emailClaim)).committed).toBe(false);

    const invalidDomain = makeManifest("invalid-domain");
    invalidDomain.startups[0].claims.find((claim) => claim.key === "website")!.value = "https://fake.invalid";
    expect((await importDirectoryManifest(invalidDomain)).committed).toBe(false);
  });

  it("keeps changed claims CONFLICTED until selected by a human", async () => {
    const first = makeManifest("conflict");
    expect((await importDirectoryManifest(first)).committed).toBe(true);
    const second = structuredClone(first);
    second.sources[0].ref = "source-conflict-update";
    second.sources[0].title = "Synthetic changed source";
    second.sources[0].url = "https://reachpilot-updated-fixture.com/about";
    second.sources[0].accessedAt = "2026-12-02T10:00:00Z";
    second.sources = [second.sources[0]];
    for (const evidence of second.evidence) {
      evidence.ref = `${evidence.ref}-update`;
      evidence.sourceRef = "source-conflict-update";
      evidence.excerpt = `${evidence.excerpt} Updated evidence.`;
    }
    second.startups[0].claims.find((claim) => claim.key === "sector")!.value = "Different synthetic sector";
    second.startups[0].nameEvidenceRef += "-update";
    second.startups[0].claims.forEach((claim) => (claim.evidenceRef += "-update"));
    second.founders[0].nameEvidenceRef += "-update";
    second.founderStartups[0].evidenceRef += "-update";

    const result = await importDirectoryManifest(second);
    const startup = await prisma.startup.findFirstOrThrow({ where: { name: "Test Company conflict" } });
    const sectorFacts = await prisma.startupFact.findMany({ where: { startupId: startup.id, key: "sector" } });

    expect(result.rejected).toEqual([]);
    expect(result.committed).toBe(true);
    expect(result.conflicted.some((entry) => entry.key === "sector")).toBe(true);
    expect(sectorFacts.filter((fact) => fact.status === "CURRENT").map((fact) => fact.value)).toEqual(["Synthetic software"]);
    expect(sectorFacts.filter((fact) => fact.status === "CONFLICTED").map((fact) => fact.value)).toEqual(["Different synthetic sector"]);
    expect(sectorFacts.find((fact) => fact.status === "CONFLICTED")).toMatchObject({
      provenance: "SOURCE_STATED",
      curatorReviewedAt: null,
    });
  });

  it("keeps a changed founder-startup role CONFLICTED", async () => {
    const first = makeManifest("role-conflict");
    const firstResult = await importDirectoryManifest(first);
    expect(firstResult.committed).toBe(true);
    const second = structuredClone(first);
    second.founderStartups[0].role = "Chief Executive Officer";
    const result = await importDirectoryManifest(second);
    const founderId = firstResult.created.find((entry) => entry.type === "founder")?.recordId;
    const startupId = firstResult.created.find((entry) => entry.type === "startup")?.recordId;
    const roles = await prisma.founderStartup.findMany({ where: { founderId, startupId } });

    expect(result.committed).toBe(true);
    expect(result.conflicted.some((entry) => entry.type === "founderStartup")).toBe(true);
    expect(roles).toHaveLength(2);
    expect(roles.find((relation) => relation.role === "Co-founder")?.status).toBe("CURRENT");
    const candidate = roles.find((relation) => relation.role === "Chief Executive Officer");
    expect(candidate?.status).toBe("CONFLICTED");

    await selectCurrentFounderStartup(founderId!, startupId!, candidate!.id);
    const resolved = await prisma.founderStartup.findMany({ where: { founderId, startupId } });
    expect(resolved.find((relation) => relation.role === "Co-founder")?.status).toBe("STALE");
    expect(resolved.find((relation) => relation.role === "Chief Executive Officer")?.status).toBe("CURRENT");
  });

  it("rolls back every write when a later relationship insert fails", async () => {
    const manifest = makeManifest("rollback");
    const before = {
      sources: await prisma.source.count(),
      evidence: await prisma.evidence.count(),
      startups: await prisma.startup.count(),
      founders: await prisma.founder.count(),
      startupFacts: await prisma.startupFact.count(),
      founderFacts: await prisma.founderFact.count(),
      relationships: await prisma.founderStartup.count(),
    };
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER reject_directory_test_relationship
      BEFORE INSERT ON "FounderStartup"
      BEGIN
        SELECT RAISE(ABORT, 'synthetic importer failure');
      END;
    `);

    try {
      await expect(importDirectoryManifest(manifest)).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS reject_directory_test_relationship");
    }

    expect({
      sources: await prisma.source.count(),
      evidence: await prisma.evidence.count(),
      startups: await prisma.startup.count(),
      founders: await prisma.founder.count(),
      startupFacts: await prisma.startupFact.count(),
      founderFacts: await prisma.founderFact.count(),
      relationships: await prisma.founderStartup.count(),
    }).toEqual(before);
  });

  it("joins a caller transaction without opening a nested transaction", async () => {
    const manifest = makeManifest("outer-transaction");
    const before = await prisma.startup.count();
    await expect(
      prisma.$transaction(async (tx) => {
        const result = await importDirectoryManifestInTransaction(manifest, tx);
        expect(result.committed).toBe(true);
        throw new Error("rollback caller transaction");
      }),
    ).rejects.toThrow("rollback caller transaction");
    expect(await prisma.startup.count()).toBe(before);
  });

  it("rejects the separate fictional example manifest", async () => {
    const example = await (await import("node:fs/promises")).readFile(
      new URL("../../../examples/directory/illustrative-manifest.json", import.meta.url),
      "utf8",
    );
    const result = await importDirectoryManifest(JSON.parse(example));
    expect(result.committed).toBe(false);
    expect(result.rejected.some((entry) => entry.path?.includes("illustrativeOnly"))).toBe(true);
  });
});
