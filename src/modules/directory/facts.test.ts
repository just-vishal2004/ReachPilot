import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import {
  createFounder,
  createStartup,
  recordFounderFact,
  recordStartupFact,
  selectCurrentFounderFact,
  selectCurrentStartupFact,
} from "./facts";
import { factProvenanceSchema } from "./provenance";

let sourceNumber = 0;

const sourceStatedProvenance = { provenance: "SOURCE_STATED" as const };

async function createEvidence(excerpt: string) {
  sourceNumber += 1;
  const source = await prisma.source.create({
    data: {
      sourceType: "TEST_FIXTURE",
      title: `Synthetic test source ${sourceNumber}`,
      url: `https://example.test/fact-history/${sourceNumber}`,
      accessedAt: new Date(),
      evidence: {
        create: { excerpt },
      },
    },
    include: { evidence: true },
  });

  return source.evidence[0];
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-fact-history-")) {
    throw new Error("Run this suite with npm run test:fact-history to use its isolated database.");
  }

  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("directory fact history", () => {
  it("stores explicit source-stated provenance and leaves curator review unset", async () => {
    const evidence = await createEvidence("Synthetic source explicitly states a website.");
    const startup = await createStartup({
      name: "Provenance Source-Stated Startup",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const fact = await prisma.startupFact.findFirstOrThrow({
      where: { startupId: startup.id, key: "name" },
    });

    expect(fact).toMatchObject({ provenance: "SOURCE_STATED", curatorReviewedAt: null });
    expect(fact.derivationRule).toBeNull();
    expect(fact.derivationNote).toBeNull();

    const reviewedAt = "2026-12-06T12:30:00+05:30";
    const founder = await createFounder({
      name: "Explicitly Reviewed Synthetic Founder",
      evidenceId: evidence.id,
      provenance: "SOURCE_STATED",
      curatorReviewedAt: reviewedAt,
    });
    const founderNameFact = await prisma.founderFact.findFirstOrThrow({
      where: { founderId: founder.id, key: "name" },
    });
    expect(founderNameFact.curatorReviewedAt?.toISOString()).toBe(new Date(reviewedAt).toISOString());
  });

  it("accepts normalized and inferred provenance with required explanations", async () => {
    const evidence = await createEvidence("Synthetic source says Bangalore is the headquarters.");
    const startup = await createStartup({
      name: "Provenance Normalization Startup",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const normalized = await recordStartupFact(startup.id, {
      key: "country",
      value: "India",
      evidenceId: evidence.id,
      provenance: "NORMALIZED",
      derivationRule: "HQ_CITY_TO_COUNTRY_V1",
      derivationNote: "Bangalore maps to India under the named headquarters-city rule.",
    });
    const inferred = await recordFounderFact(
      (await createFounder({ name: "Provenance Inferred Founder", evidenceId: evidence.id, ...sourceStatedProvenance })).id,
      {
        key: "name",
        value: "Inferred Founder Name",
        evidenceId: evidence.id,
        provenance: "INFERRED",
        derivationNote: "This synthetic inference exists only to exercise the provenance validator.",
      },
    );

    expect(normalized).toMatchObject({
      provenance: "NORMALIZED",
      derivationRule: "HQ_CITY_TO_COUNTRY_V1",
      curatorReviewedAt: null,
    });
    expect(inferred).toMatchObject({ provenance: "INFERRED", curatorReviewedAt: null });
  });

  it("rejects missing normalization metadata and unsupported provenance before writes", async () => {
    const evidence = await createEvidence("Synthetic source for invalid provenance tests.");
    const startup = await createStartup({
      name: "Invalid Provenance Startup",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const before = await prisma.startupFact.count({ where: { startupId: startup.id } });

    for (const invalid of [
      { provenance: "NORMALIZED" },
      { provenance: "NORMALIZED", derivationRule: "RULE_V1" },
      { provenance: "NORMALIZED", derivationNote: "Rule intentionally missing." },
      { provenance: "SOURCE_STATED", derivationNote: "This is not source-stated metadata." },
      { provenance: "UNKNOWN" },
    ]) {
      expect(factProvenanceSchema.safeParse(invalid).success).toBe(false);
      await expect(
        recordStartupFact(startup.id, {
          key: "country",
          value: "India",
          evidenceId: evidence.id,
          ...invalid,
        } as never),
      ).rejects.toThrow();
    }

    expect(await prisma.startupFact.count({ where: { startupId: startup.id } })).toBe(before);
  });

  it("retains provenance as a fact becomes conflicted and is curator-resolved", async () => {
    const firstEvidence = await createEvidence("Synthetic source supports the first value.");
    const secondEvidence = await createEvidence("Synthetic source supports a normalized alternative.");
    const startup = await createStartup({
      name: "Provenance Conflict Startup",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    const original = await recordStartupFact(startup.id, {
      key: "country",
      value: "India",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    const candidate = await recordStartupFact(startup.id, {
      key: "country",
      value: "Bharat",
      evidenceId: secondEvidence.id,
      provenance: "NORMALIZED",
      derivationRule: "SYNTHETIC_RULE_V1",
      derivationNote: "A synthetic rule used solely for this test.",
    });

    expect(candidate.status).toBe("CONFLICTED");
    await selectCurrentStartupFact(startup.id, candidate.id);

    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
      status: "STALE",
      provenance: "SOURCE_STATED",
    });
    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: candidate.id } })).toMatchObject({
      status: "CURRENT",
      provenance: "NORMALIZED",
      derivationRule: "SYNTHETIC_RULE_V1",
      derivationNote: "A synthetic rule used solely for this test.",
      curatorReviewedAt: null,
    });
  });

  it("retains FounderFact provenance through conflict and curator selection", async () => {
    const firstEvidence = await createEvidence("Synthetic source supports the original founder name.");
    const secondEvidence = await createEvidence("Synthetic source supports an alternate founder name.");
    const founder = await createFounder({
      name: "Original Synthetic Founder",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    const original = await prisma.founderFact.findFirstOrThrow({
      where: { founderId: founder.id, key: "name", status: "CURRENT" },
    });
    const candidate = await recordFounderFact(founder.id, {
      key: "name",
      value: "Alternate Synthetic Founder",
      evidenceId: secondEvidence.id,
      provenance: "NORMALIZED",
      derivationRule: "SYNTHETIC_FOUNDER_NAME_RULE_V1",
      derivationNote: "Synthetic explanation used only for conflict lifecycle coverage.",
    });

    expect(candidate.status).toBe("CONFLICTED");
    await selectCurrentFounderFact(founder.id, candidate.id);

    expect(await prisma.founderFact.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
      status: "STALE",
      provenance: "SOURCE_STATED",
      curatorReviewedAt: null,
    });
    expect(await prisma.founderFact.findUniqueOrThrow({ where: { id: candidate.id } })).toMatchObject({
      status: "CURRENT",
      provenance: "NORMALIZED",
      derivationRule: "SYNTHETIC_FOUNDER_NAME_RULE_V1",
      derivationNote: "Synthetic explanation used only for conflict lifecycle coverage.",
      curatorReviewedAt: null,
    });
    expect((await prisma.founder.findUniqueOrThrow({ where: { id: founder.id } })).name)
      .toBe("Alternate Synthetic Founder");
  });

  it("creates a startup name fact linked to its source evidence", async () => {
    const evidence = await createEvidence("Synthetic source names the test startup.");
    const startup = await createStartup({ name: "Test Startup One", evidenceId: evidence.id, ...sourceStatedProvenance });
    const saved = await prisma.startup.findUniqueOrThrow({
      where: { id: startup.id },
      include: {
        selectedNameFact: {
          include: { evidence: { include: { source: true } } },
        },
      },
    });

    expect(saved.name).toBe("Test Startup One");
    expect(saved.selectedNameFact).toMatchObject({
      key: "name",
      value: saved.name,
      status: "CURRENT",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    expect(saved.selectedNameFact?.evidence.source.url).toContain("example.test");
  });

  it("creates a founder name fact linked to its source evidence", async () => {
    const evidence = await createEvidence("Synthetic source names the test founder.");
    const founder = await createFounder({ name: "Test Founder One", evidenceId: evidence.id, ...sourceStatedProvenance });
    const saved = await prisma.founder.findUniqueOrThrow({
      where: { id: founder.id },
      include: {
        selectedNameFact: {
          include: { evidence: { include: { source: true } } },
        },
      },
    });

    expect(saved.name).toBe("Test Founder One");
    expect(saved.selectedNameFact).toMatchObject({
      key: "name",
      value: saved.name,
      status: "CURRENT",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    expect(saved.selectedNameFact?.evidence.source.url).toContain("example.test");
  });

  it("rejects missing evidence and rolls back preceding writes", async () => {
    const initialEvidence = await createEvidence("Synthetic source supports the initial fact.");
    const startup = await createStartup({
      name: "Test Startup Invalid Evidence",
      evidenceId: initialEvidence.id,
      ...sourceStatedProvenance,
    });
    const current = await recordStartupFact(startup.id, {
      key: "website",
      value: "https://example.test/initial",
      evidenceId: initialEvidence.id,
      ...sourceStatedProvenance,
    });

    await expect(
      recordStartupFact(startup.id, {
        key: "website",
        value: "https://example.test/replacement",
        evidenceId: "missing-evidence-id",
        ...sourceStatedProvenance,
      }),
    ).rejects.toThrow();

    const facts = await prisma.startupFact.findMany({
      where: { startupId: startup.id, key: "website" },
      orderBy: { createdAt: "asc" },
    });
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ id: current.id, status: "CURRENT" });

    const startupCount = await prisma.startup.count({
      where: { name: "Startup with invalid evidence" },
    });
    await expect(
      createStartup({ name: "Startup with invalid evidence", evidenceId: "missing-evidence-id", ...sourceStatedProvenance }),
    ).rejects.toThrow();
    expect(
      await prisma.startup.count({ where: { name: "Startup with invalid evidence" } }),
    ).toBe(startupCount);
  });

  it("keeps a conflicting claim CONFLICTED without replacing the selected current fact", async () => {
    const evidence = await createEvidence("Synthetic source supports the first sector.");
    const conflictingEvidence = await createEvidence("Synthetic source supports a different sector.");
    const startup = await createStartup({ name: "Test Startup Conflict", evidenceId: evidence.id, ...sourceStatedProvenance });
    const current = await recordStartupFact(startup.id, {
      key: "sector",
      value: "Synthetic sector A",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const conflicting = await recordStartupFact(startup.id, {
      key: "sector",
      value: "Synthetic sector B",
      evidenceId: conflictingEvidence.id,
      ...sourceStatedProvenance,
    });

    expect(conflicting.status).toBe("CONFLICTED");
    expect(
      await prisma.startupFact.findUniqueOrThrow({ where: { id: current.id } }),
    ).toMatchObject({ status: "CURRENT", value: "Synthetic sector A" });
    expect(
      await prisma.startupFact.findUniqueOrThrow({ where: { id: conflicting.id } }),
    ).toMatchObject({ status: "CONFLICTED", value: "Synthetic sector B" });
  });

  it("marks the previous current fact STALE when a reviewed fact is selected", async () => {
    const firstEvidence = await createEvidence("Synthetic source supports the original fact.");
    const secondEvidence = await createEvidence("Synthetic source supports the reviewed fact.");
    const startup = await createStartup({ name: "Test Startup Selection", evidenceId: firstEvidence.id, ...sourceStatedProvenance });
    const previous = await recordStartupFact(startup.id, {
      key: "sector",
      value: "Synthetic sector A",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    const candidate = await recordStartupFact(startup.id, {
      key: "sector",
      value: "Synthetic sector B",
      evidenceId: secondEvidence.id,
      ...sourceStatedProvenance,
    });

    await selectCurrentStartupFact(startup.id, candidate.id);

    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: previous.id } })).toMatchObject({
      status: "STALE",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: candidate.id } })).toMatchObject({
      status: "CURRENT",
      evidenceId: secondEvidence.id,
      ...sourceStatedProvenance,
    });
  });

  it.each(["startup", "founder"] as const)(
    "updates the displayed %s name when a reviewed name fact is selected",
    async (entityType) => {
      const initialEvidence = await createEvidence(`Synthetic source names the initial ${entityType}.`);
      const reviewedEvidence = await createEvidence(`Synthetic source names the reviewed ${entityType}.`);

      if (entityType === "startup") {
        const startup = await createStartup({
          name: "Test Startup Old Name",
          evidenceId: initialEvidence.id,
          ...sourceStatedProvenance,
        });
        const candidate = await recordStartupFact(startup.id, {
          key: "name",
          value: "Test Startup Reviewed Name",
          evidenceId: reviewedEvidence.id,
          ...sourceStatedProvenance,
        });

        await selectCurrentStartupFact(startup.id, candidate.id);

        const saved = await prisma.startup.findUniqueOrThrow({
          where: { id: startup.id },
          include: { selectedNameFact: true },
        });
        expect(saved.name).toBe("Test Startup Reviewed Name");
        expect(saved.selectedNameFact).toMatchObject({ id: candidate.id, status: "CURRENT" });
      } else {
        const founder = await createFounder({
          name: "Test Founder Old Name",
          evidenceId: initialEvidence.id,
          ...sourceStatedProvenance,
        });
        const candidate = await recordFounderFact(founder.id, {
          key: "name",
          value: "Test Founder Reviewed Name",
          evidenceId: reviewedEvidence.id,
          ...sourceStatedProvenance,
        });

        await selectCurrentFounderFact(founder.id, candidate.id);

        const saved = await prisma.founder.findUniqueOrThrow({
          where: { id: founder.id },
          include: { selectedNameFact: true },
        });
        expect(saved.name).toBe("Test Founder Reviewed Name");
        expect(saved.selectedNameFact).toMatchObject({ id: candidate.id, status: "CURRENT" });
      }
    },
  );

  it("rejects a startup fact belonging to another startup without changing either", async () => {
    const evidence = await createEvidence("Synthetic source supports both test fixtures.");
    const expectedStartup = await createStartup({
      name: "Test Startup Expected",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const otherStartup = await createStartup({
      name: "Test Startup Other",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const expectedFact = await recordStartupFact(expectedStartup.id, {
      key: "sector",
      value: "Expected sector",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const otherFact = await recordStartupFact(otherStartup.id, {
      key: "sector",
      value: "Other sector",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });

    await expect(selectCurrentStartupFact(expectedStartup.id, otherFact.id)).rejects.toThrow();

    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: expectedFact.id } })).toMatchObject({
      status: "CURRENT",
      value: "Expected sector",
    });
    expect(await prisma.startupFact.findUniqueOrThrow({ where: { id: otherFact.id } })).toMatchObject({
      status: "CURRENT",
      value: "Other sector",
    });
  });

  it("rejects a founder fact belonging to another founder without changing either", async () => {
    const evidence = await createEvidence("Synthetic source supports both founder fixtures.");
    const expectedFounder = await createFounder({
      name: "Test Founder Expected",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const otherFounder = await createFounder({
      name: "Test Founder Other",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const expectedFact = await recordFounderFact(expectedFounder.id, {
      key: "role",
      value: "Expected role",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });
    const otherFact = await recordFounderFact(otherFounder.id, {
      key: "role",
      value: "Other role",
      evidenceId: evidence.id,
      ...sourceStatedProvenance,
    });

    await expect(selectCurrentFounderFact(expectedFounder.id, otherFact.id)).rejects.toThrow();

    expect(await prisma.founderFact.findUniqueOrThrow({ where: { id: expectedFact.id } })).toMatchObject({
      status: "CURRENT",
      value: "Expected role",
    });
    expect(await prisma.founderFact.findUniqueOrThrow({ where: { id: otherFact.id } })).toMatchObject({
      status: "CURRENT",
      value: "Other role",
    });
  });

  it("retains replaced facts and their original evidence", async () => {
    const firstEvidence = await createEvidence("Synthetic source one supports the website claim.");
    const secondEvidence = await createEvidence("Synthetic source two confirms the website claim.");
    const startup = await createStartup({ name: "Test Startup History", evidenceId: firstEvidence.id, ...sourceStatedProvenance });
    const previous = await recordStartupFact(startup.id, {
      key: "website",
      value: "https://example.test/synthetic-startup",
      evidenceId: firstEvidence.id,
      ...sourceStatedProvenance,
    });
    const replacement = await recordStartupFact(startup.id, {
      key: "website",
      value: "https://example.test/synthetic-startup",
      evidenceId: secondEvidence.id,
      ...sourceStatedProvenance,
    });

    const historical = await prisma.startupFact.findUniqueOrThrow({
      where: { id: previous.id },
      include: { evidence: { include: { source: true } } },
    });
    const current = await prisma.startupFact.findUniqueOrThrow({
      where: { id: replacement.id },
      include: { evidence: { include: { source: true } } },
    });

    expect(historical.status).toBe("STALE");
    expect(historical.evidence.excerpt).toContain("source one");
    expect(historical.evidenceId).toBe(firstEvidence.id);
    expect(historical.evidence.source.title).toContain("Synthetic test source");
    expect(current.status).toBe("CURRENT");
    expect(current.evidence.excerpt).toContain("source two");
  });
});
