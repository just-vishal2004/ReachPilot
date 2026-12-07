import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import { createFounder, createStartup } from "@/modules/directory/facts";
import { runFounderMatches } from "./run";
import { extractMatchingTerms, normalizeText } from "./normalization";
import { scoreFounderMatches, type ConfirmedMatchProfile, type MatchDirectory, type MatchFact } from "./score";
import { matchExplanationSchema } from "./matching-schema";

let counter = 0;

function profileFixture(overrides: Partial<ConfirmedMatchProfile> = {}): ConfirmedMatchProfile {
  return {
    id: "profile-1",
    summary: "I build analytics products with data platforms and computer science.",
    interests: "fintech analytics",
    skills: [{ id: "skill-1", name: "analytics", level: "advanced" }],
    experiences: [{ id: "experience-1", organization: "Data Labs", role: "Analytics Engineer", description: "Built analytics and data platforms", startYear: 2020, endYear: 2025 }],
    education: [{ id: "education-1", institution: "Institute of Technology", qualification: "BSc", fieldOfStudy: "Computer Science", startYear: 2016, endYear: 2020 }],
    ...overrides,
  };
}

function fact(id: string, key: string, value: string, options: Partial<MatchFact> = {}): MatchFact {
  const evidenceId = `evidence-${id}`;
  return {
    id,
    key,
    value,
    status: "CURRENT",
    provenance: "SOURCE_STATED",
    derivationRule: null,
    derivationNote: null,
    curatorReviewedAt: null,
    evidence: {
      id: evidenceId,
      excerpt: `Synthetic source excerpt supports ${value}.`,
      locator: "Synthetic test fixture",
      source: { id: `source-${id}`, title: "Synthetic test source", url: `https://example.test/${id}`, accessedAt: new Date("2026-12-01T00:00:00Z") },
    },
    ...options,
  };
}

function directoryFixture(overrides: Partial<MatchDirectory> = {}): MatchDirectory {
  const startupFacts = [
    fact("startup-name", "name", "Synthetic Analytics Startup"),
    fact("country", "country", "India"),
    fact("headquarters", "headquarters", "Bengaluru, India"),
    fact("sector", "sector", "fintech analytics"),
    fact("description", "description", "Builds analytics and data platforms for computer science teams"),
  ];
  const founderFacts = [fact("founder-name", "name", "Synthetic Founder")];
  return {
    startups: [{ id: "startup-1", name: "Synthetic Analytics Startup", archivedAt: null, selectedNameFactId: "startup-name", facts: startupFacts }],
    founders: [{ id: "founder-1", name: "Synthetic Founder", archivedAt: null, selectedNameFactId: "founder-name", facts: founderFacts }],
    relationships: [{
      id: "relation-1", founderId: "founder-1", startupId: "startup-1", role: "Co-founder of an analytics company", status: "CURRENT",
      evidence: { id: "relation-evidence", excerpt: "Synthetic source says this founder is a co-founder.", locator: "Test", source: { id: "relation-source", title: "Synthetic relationship source", url: "https://example.test/relation", accessedAt: new Date("2026-12-01T00:00:00Z") } },
    }],
    ...overrides,
  };
}

async function createEvidence(label: string) {
  counter += 1;
  const source = await prisma.source.create({
    data: { sourceType: "COMPANY_WEBSITE", title: `Synthetic ${label}`, url: `https://matching-${counter}.example.test/page`, accessedAt: new Date("2026-12-01T00:00:00Z") },
  });
  return prisma.evidence.create({ data: { sourceId: source.id, excerpt: `Synthetic evidence for ${label}.`, locator: "Test fixture" } });
}

async function createEligibleDirectory(label: string) {
  const startupNameEvidence = await createEvidence(`${label} startup name`);
  const startup = await createStartup({ name: `Synthetic ${label} Startup`, evidenceId: startupNameEvidence.id, provenance: "SOURCE_STATED" });
  for (const [key, value] of [
    ["country", "India"],
    ["headquarters", "Bengaluru, India"],
    ["sector", "fintech analytics"],
    ["description", "Builds analytics and data platforms"],
  ]) {
    const evidence = await createEvidence(`${label} ${key}`);
    await prisma.startupFact.create({ data: { startupId: startup.id, key, value, evidenceId: evidence.id, status: "CURRENT", provenance: "SOURCE_STATED" } });
  }
  const founderNameEvidence = await createEvidence(`${label} founder name`);
  const founder = await createFounder({ name: `Synthetic ${label} Founder`, evidenceId: founderNameEvidence.id, provenance: "SOURCE_STATED" });
  const relationEvidence = await createEvidence(`${label} relationship`);
  await prisma.founderStartup.create({ data: { founderId: founder.id, startupId: startup.id, role: "Co-founder of an analytics company", status: "CURRENT", evidenceId: relationEvidence.id } });
  return { startup, founder };
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-matching-")) {
    throw new Error("Run matching tests with npm run test:matching to use an isolated database.");
  }
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("matching normalization and pure scoring", () => {
  it("normalizes Unicode, punctuation, case, aliases, and whitespace deterministically", () => {
    expect(normalizeText("  ＪＡＶＡＳＣＲＩＰＴ,  C++ ")).toBe("javascript cplusplus");
    expect(extractMatchingTerms(["JS", "JavaScript", "analytics"]).filter((term) => term === "javascript")).toHaveLength(1);
    expect(extractMatchingTerms(["C#", ".NET"])).toContain("csharp");
    expect(extractMatchingTerms(["JavaScript"])).not.toContain("java");
  });

  it("scores all configured components and validates the explainability snapshot", () => {
    const result = scoreFounderMatches(profileFixture(), directoryFixture());
    expect(result.exclusions).toEqual([]);
    expect(result.matches).toHaveLength(1);
    const match = result.matches[0];
    expect(match.explanation.score).toBeGreaterThan(0);
    expect(match.explanation.evidenceCoverage).toBe(1);
    expect(Object.values(match.explanation.components).map((item) => item.weight)).toEqual([30, 25, 15, 15, 10, 5]);
    expect(match.explanation.components.skills.matchedTerms).toContain("analytics");
    expect(Object.values(match.explanation.components).every((item) => item.active)).toBe(true);
    expect(Object.values(match.explanation.components).every((item) => item.matchedTerms.length > 0)).toBe(true);
    expect(match.explanation.components.experience.profileRecordIds).toContain("experience-1");
    expect(matchExplanationSchema.safeParse(match.explanation).success).toBe(true);
    expect(match.explanation.relationshipReviewLimitation).toContain("does not store curator review status");
    expect(match.explanation.relationshipEvidence.evidenceId).toBe("relation-evidence");
  });

  it("does not penalize absent profile signals and reports reduced evidence coverage", () => {
    const result = scoreFounderMatches(profileFixture({ skills: [{ id: "skill-only", name: "analytics", level: null }], experiences: [], interests: null, education: [], summary: null }), directoryFixture());
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].explanation.evidenceCoverage).toBe(0.4);
    expect(result.matches[0].explanation.score).toBe(100);
    expect(result.matches[0].explanation.missingProfileSignals).toContain("professional interests");
  });

  it("excludes comparisons with no usable profile signals and zero-overlap comparisons", () => {
    const noSignals = scoreFounderMatches(profileFixture({ skills: [], experiences: [], education: [], summary: null, interests: null }), directoryFixture());
    expect(noSignals.matches).toEqual([]);
    expect(noSignals.exclusions.some((item) => item.reason === "NO_USABLE_COMPARISON_SIGNALS")).toBe(true);
    const zero = scoreFounderMatches(profileFixture({ skills: [{ id: "s", name: "accounting", level: null }], experiences: [], education: [], interests: null, summary: null }), directoryFixture());
    expect(zero.matches).toEqual([]);
    expect(zero.exclusions.some((item) => item.reason === "ZERO_OVERLAP")).toBe(true);
  });

  it("rejects unreviewed normalized and inferred required facts", () => {
    for (const provenance of ["NORMALIZED", "INFERRED"]) {
      const directory = directoryFixture();
      const country = directory.startups[0].facts.find((item) => item.key === "country")!;
      country.provenance = provenance;
      country.derivationRule = provenance === "NORMALIZED" ? "CITY_TO_COUNTRY_V1" : null;
      country.derivationNote = "Derived from the headquarters city in the supported source.";
      const result = scoreFounderMatches(profileFixture(), directory);
      expect(result.matches).toEqual([]);
      expect(result.exclusions.some((item) => item.reason === "MISSING_OR_UNSUPPORTED_COUNTRY")).toBe(true);
    }
  });

  it("accepts a normalized required claim only with valid derivation metadata and review", () => {
    const directory = directoryFixture();
    const country = directory.startups[0].facts.find((item) => item.key === "country")!;
    country.provenance = "NORMALIZED";
    country.derivationRule = "HQ_CITY_TO_COUNTRY_V1";
    country.derivationNote = "The sourced headquarters city maps to the country using the named rule.";
    country.curatorReviewedAt = new Date("2026-12-02T00:00:00Z");
    expect(scoreFounderMatches(profileFixture(), directory).matches).toHaveLength(1);
  });

  it("rejects missing evidence, unresolved required conflicts, and invalid statuses", () => {
    const missingEvidence = directoryFixture();
    missingEvidence.startups[0].facts.find((item) => item.key === "headquarters")!.evidence = null;
    expect(scoreFounderMatches(profileFixture(), missingEvidence).matches).toEqual([]);
    const conflicted = directoryFixture();
    conflicted.startups[0].facts.push(fact("country-conflict", "country", "Singapore", { status: "CONFLICTED" }));
    expect(scoreFounderMatches(profileFixture(), conflicted).exclusions.some((item) => item.reason === "UNRESOLVED_REQUIRED_STARTUP_FACT_CONFLICT")).toBe(true);
    const staleRelation = directoryFixture();
    staleRelation.relationships[0].status = "STALE";
    expect(scoreFounderMatches(profileFixture(), staleRelation).exclusions.some((item) => item.reason === "STALE_OR_CONFLICTED_RELATIONSHIP")).toBe(true);
    const legacyUnknown = directoryFixture();
    const country = legacyUnknown.startups[0].facts.find((item) => item.key === "country")!;
    country.provenance = "UNKNOWN";
    expect(scoreFounderMatches(profileFixture(), legacyUnknown).exclusions.some((item) => item.reason === "MISSING_OR_UNSUPPORTED_COUNTRY")).toBe(true);
    const staleFact = directoryFixture();
    staleFact.startups[0].facts.find((item) => item.key === "headquarters")!.status = "STALE";
    expect(scoreFounderMatches(profileFixture(), staleFact).exclusions.some((item) => item.reason === "MISSING_OR_UNSUPPORTED_HEADQUARTERS")).toBe(true);
  });

  it("does not use a current optional fact while another claim for its key is conflicted", () => {
    const directory = directoryFixture();
    directory.startups[0].facts.push(fact("sector-conflict", "sector", "healthcare", { status: "CONFLICTED" }));
    const match = scoreFounderMatches(profileFixture(), directory).matches[0];
    expect(match.explanation.components.skills.directoryTerms).not.toContain("fintech");
    expect(match.explanation.ignoredFacts.some((item) => item.factId === "sector" && item.reason.includes("unresolved conflicting"))).toBe(true);
  });

  it("records exclusion reasons for archived entities, non-India claims, and unsupported relationship evidence", () => {
    const archived = directoryFixture();
    archived.startups[0].archivedAt = new Date();
    expect(scoreFounderMatches(profileFixture(), archived).exclusions.some((item) => item.reason === "ARCHIVED_STARTUP")).toBe(true);
    const nonIndia = directoryFixture();
    nonIndia.startups[0].facts.find((item) => item.key === "country")!.value = "Singapore";
    expect(scoreFounderMatches(profileFixture(), nonIndia).exclusions.some((item) => item.reason === "COUNTRY_NOT_INDIA")).toBe(true);
    const unsupported = directoryFixture();
    unsupported.relationships[0].evidence = { ...unsupported.relationships[0].evidence!, source: null };
    expect(scoreFounderMatches(profileFixture(), unsupported).exclusions.some((item) => item.reason === "MISSING_OR_UNSUPPORTED_RELATIONSHIP_EVIDENCE")).toBe(true);
    const blankRole = directoryFixture();
    blankRole.relationships[0].role = "  ";
    expect(scoreFounderMatches(profileFixture(), blankRole).exclusions.some((item) => item.reason === "MISSING_RELATIONSHIP_ROLE")).toBe(true);
    const emptyExcerpt = directoryFixture();
    emptyExcerpt.relationships[0].evidence!.excerpt = "   ";
    expect(scoreFounderMatches(profileFixture(), emptyExcerpt).exclusions.some((item) => item.reason === "MISSING_OR_UNSUPPORTED_RELATIONSHIP_EVIDENCE")).toBe(true);
  });

  it("reports a founder without any relationship instead of silently dropping them", () => {
    const directory = directoryFixture({ relationships: [] });
    const result = scoreFounderMatches(profileFixture(), directory);
    expect(result.matches).toEqual([]);
    expect(result.exclusions.some((item) => item.reason === "NO_FOUNDER_RELATIONSHIP")).toBe(true);
    expect(result.exclusions.some((item) => item.reason === "STARTUP_WITHOUT_FOUNDER_RELATIONSHIP")).toBe(true);
  });

  it("uses best relationship per founder and deterministic score/name/ID tie breaks", () => {
    const directory = directoryFixture();
    const secondFacts = directory.startups[0].facts.map((item) => ({ ...item, id: `second-${item.id}`, evidence: item.evidence ? { ...item.evidence, id: `second-${item.evidence.id}` } : null }));
    secondFacts.find((item) => item.key === "name")!.value = "Alpha Analytics Startup";
    const secondStartup = { ...directory.startups[0], id: "startup-2", name: "Alpha Analytics Startup", selectedNameFactId: secondFacts.find((item) => item.key === "name")!.id, facts: secondFacts };
    const secondRelation = { ...directory.relationships[0], id: "relation-2", startupId: "startup-2", role: "Co-founder of an analytics company" };
    const result = scoreFounderMatches(profileFixture(), { ...directory, startups: [...directory.startups, secondStartup], relationships: [...directory.relationships, secondRelation] });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].explanation.selectedOpportunity.startupName).toBe("Alpha Analytics Startup");
  });
});

describe("transactional matching runs", () => {
  async function makeConfirmedProfile(label: string) {
    const user = await prisma.user.upsert({ where: { id: "reachpilot-local-user" }, create: { id: "reachpilot-local-user" }, update: {} });
    const existing = await prisma.professionalProfile.findUnique({ where: { userId: user.id } });
    if (existing) return existing;
    await prisma.resumeDocument.create({ data: {
      userId: user.id,
      storageKey: `synthetic-match-${label}-${counter++}`,
      originalFileName: "synthetic-resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      extractionStatus: "EXTRACTED",
      profileConfirmedAt: new Date("2026-12-01T00:00:00Z"),
    } });
    const profile = await prisma.professionalProfile.create({ data: { userId: user.id, summary: "I build analytics products with data platforms.", interests: "fintech analytics" } });
    await prisma.profileSkill.create({ data: { profileId: profile.id, name: `analytics-${label}` } });
    await prisma.profileExperience.create({ data: { profileId: profile.id, organization: "Data Labs", role: "Analytics Engineer", description: "Built analytics and data platforms" } });
    await prisma.profileEducation.create({ data: { profileId: profile.id, institution: "Institute of Technology", qualification: "BSc", fieldOfStudy: "Computer Science" } });
    return profile;
  }

  it("persists one best result per founder and keeps prior explicit runs", async () => {
    const profile = await makeConfirmedProfile("history");
    await createEligibleDirectory("history-one");
    await createEligibleDirectory("history-two");
    const first = await runFounderMatches();
    const second = await runFounderMatches();
    expect(first.algorithmVersion).toBe("deterministic-v1");
    expect(first.results).toHaveLength(2);
    expect(new Set(first.results.map((result) => result.founderId)).size).toBe(2);
    expect(first.results.map((result) => result.founderId)).toEqual(second.results.map((result) => result.founderId));
    expect(await prisma.matchRun.count({ where: { profileId: profile.id } })).toBe(2);
    expect(await prisma.matchResult.count({ where: { matchRunId: first.matchRunId } })).toBe(2);
  });

  it("rolls back the whole run if a result insert fails", async () => {
    await makeConfirmedProfile("rollback");
    await createEligibleDirectory("rollback");
    const before = await prisma.matchRun.count();
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "fail_matching_result" BEFORE INSERT ON "MatchResult" BEGIN SELECT RAISE(ABORT, 'synthetic result failure'); END`);
    try {
      await expect(runFounderMatches()).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "fail_matching_result"`);
    }
    expect(await prisma.matchRun.count()).toBe(before);
  });
});
