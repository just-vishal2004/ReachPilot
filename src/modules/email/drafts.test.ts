import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PATCH } from "@/app/api/email-drafts/[id]/route";
import { POST as CREATE } from "@/app/api/founders/[founderId]/drafts/route";
import { prisma } from "@/lib/prisma";
import { createFounder, createStartup } from "@/modules/directory/facts";
import { runFounderMatches } from "@/modules/matching/run";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import { createEmailDraft, EmailDraftError, loadDraftWorkspace, regenerateEmailDraft, saveEmailDraft } from "./drafts";

let sourceCounter = 0;

async function evidence(label: string) {
  sourceCounter += 1;
  const source = await prisma.source.create({
    data: {
      sourceType: "COMPANY_WEBSITE",
      title: `Synthetic source ${label}`,
      url: `https://email-draft-${sourceCounter}.example.test/${encodeURIComponent(label)}`,
      accessedAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  return prisma.evidence.create({ data: { sourceId: source.id, excerpt: `Synthetic evidence for ${label}.`, locator: "Synthetic test fixture" } });
}

async function createFixture({ sparse = false }: { sparse?: boolean } = {}) {
  const userId = await resolveLocalUserId();
  const startupNameEvidence = await evidence("startup name");
  const startup = await createStartup({ name: "Synthetic Analytics", evidenceId: startupNameEvidence.id, provenance: "SOURCE_STATED" });
  const startupFacts: Array<[string, string]> = [
    ["country", "India"], ["headquarters", "Bengaluru, India"], ["sector", "analytics software"],
    ["description", "analytics tools for small teams"],
  ];
  const startupFactRows = new Map<string, { id: string }>();
  for (const [key, value] of startupFacts) {
    const support = await evidence(`startup ${key}`);
    startupFactRows.set(key, await prisma.startupFact.create({ data: { startupId: startup.id, key, value, evidenceId: support.id, provenance: "SOURCE_STATED" } }));
  }
  const founderNameEvidence = await evidence("founder name");
  const founder = await createFounder({ name: "Synthetic Founder", evidenceId: founderNameEvidence.id, provenance: "SOURCE_STATED" });
  const relationshipSupport = await evidence("founder startup relationship");
  const relationship = await prisma.founderStartup.create({
    data: { founderId: founder.id, startupId: startup.id, role: sparse ? "analytics co-founder" : "Co-founder", evidenceId: relationshipSupport.id },
  });
  const resume = await prisma.resumeDocument.create({
    data: {
      userId, storageKey: `email-draft-${crypto.randomUUID().replaceAll("-", "")}.pdf`,
      originalFileName: "synthetic-profile.pdf", mimeType: "application/pdf", sizeBytes: 50,
      extractionStatus: "EXTRACTED", extractedProfileJson: JSON.stringify({ skills: [{ name: "Unconfirmed Secret Skill" }], summary: "Unconfirmed resume text" }),
      profileConfirmedAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  const profile = await prisma.professionalProfile.create({
    data: { userId, summary: sparse ? "analytics" : "Confirmed product engineer with analytics experience.", interests: sparse ? null : "software products" },
  });
  const skill = sparse ? null : await prisma.profileSkill.create({ data: { profileId: profile.id, name: "analytics", level: "Advanced" } });
  const experience = sparse ? null : await prisma.profileExperience.create({ data: { profileId: profile.id, organization: "Synthetic Labs", role: "Product Engineer", description: "Built analytics tools", startYear: 2022 } });
  const run = await runFounderMatches();
  const result = run.results.find((item) => item.founderId === founder.id);
  if (!result) throw new Error("Synthetic fixture did not create an eligible match result.");
  return { userId, startup, founder, relationship, resume, profile, skill, experience, startupFactRows, matchRunId: run.matchRunId, matchResultId: result.id };
}

async function clearDatabase() {
  await prisma.emailDraft.deleteMany();
  await prisma.outreachEvent.deleteMany();
  await prisma.matchRun.deleteMany();
  await prisma.founderContact.deleteMany();
  await prisma.founderStartup.deleteMany();
  await prisma.founder.updateMany({ data: { selectedNameFactId: null } });
  await prisma.startup.updateMany({ data: { selectedNameFactId: null } });
  await prisma.founderFact.deleteMany();
  await prisma.startupFact.deleteMany();
  await prisma.founder.deleteMany();
  await prisma.startup.deleteMany();
  await prisma.evidence.deleteMany();
  await prisma.source.deleteMany();
  await prisma.user.deleteMany();
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-email-drafts-")) throw new Error("Run email drafting tests with npm run test:email-drafts.");
  await prisma.$connect();
});
beforeEach(clearDatabase);
afterAll(async () => prisma.$disconnect());

describe("deterministic email draft generation", () => {
  it("uses confirmed profile facts and current sourced facts with traceable references", async () => {
    const fixture = await createFixture();
    const draft = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    expect(draft.subject).toBe("A question about Synthetic Analytics");
    expect(draft.body).toContain("Hello Synthetic Founder");
    expect(draft.body).toContain("Co-founder");
    expect(draft.body).toContain("Product Engineer at Synthetic Labs");
    expect(draft.personalization.profileFacts.some((fact) => fact.recordId === fixture.skill!.id && fact.value === "analytics")).toBe(true);
    expect(draft.personalization.profileFacts.some((fact) => fact.recordId === fixture.experience!.id)).toBe(true);
    expect(draft.personalization.directoryFacts.some((fact) => fact.factId === fixture.startup.selectedNameFactId)).toBe(true);
    expect(draft.personalization.opportunity.relationshipEvidence.evidenceId).toBe(fixture.relationship.evidenceId);
    expect(draft.personalization.matchingSignals.some((signal) => signal.matchedTerms.includes("analytics"))).toBe(true);
    expect(draft.personalization.unavailableSignals.length).toBeGreaterThan(0);
  });

  it("does not use unconfirmed resume extraction suggestions", async () => {
    const fixture = await createFixture();
    const draft = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    expect(draft.body).not.toContain("Unconfirmed Secret Skill");
    expect(draft.body).not.toContain("Unconfirmed resume text");
    expect(JSON.stringify(draft.personalization)).not.toContain("Unconfirmed Secret Skill");
    expect(JSON.stringify(draft.personalization)).not.toContain("Unconfirmed resume text");
  });

  it("creates drafts through the API only for a valid matching result", async () => {
    const fixture = await createFixture();
    const response = await CREATE(new Request(`http://localhost/api/founders/${fixture.founder.id}/drafts`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ matchResultId: fixture.matchResultId }),
    }), { params: Promise.resolve({ founderId: fixture.founder.id }) });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ draft: { founderId: fixture.founder.id, matchResultId: fixture.matchResultId, status: "DRAFT" } });
    const invalid = await CREATE(new Request(`http://localhost/api/founders/${fixture.founder.id}/drafts`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ matchResultId: "not-a-result" }),
    }), { params: Promise.resolve({ founderId: fixture.founder.id }) });
    expect(invalid.status).toBe(404);
    expect(await prisma.emailDraft.count()).toBe(1);
  });

  it.each([
    ["stale", async (fixture: Awaited<ReturnType<typeof createFixture>>) => prisma.startupFact.update({ where: { id: fixture.startupFactRows.get("sector")!.id }, data: { status: "STALE", staleAt: new Date() } })],
    ["conflicted", async (fixture: Awaited<ReturnType<typeof createFixture>>) => { const old = await prisma.startupFact.findUniqueOrThrow({ where: { id: fixture.startupFactRows.get("sector")!.id } }); const ev = await evidence("conflicting sector"); await prisma.startupFact.create({ data: { startupId: fixture.startup.id, key: "sector", value: "different sector", evidenceId: ev.id, provenance: "SOURCE_STATED", status: "CONFLICTED" } }); return old; }],
    ["legacy UNKNOWN", async (fixture: Awaited<ReturnType<typeof createFixture>>) => prisma.startupFact.update({ where: { id: fixture.startupFactRows.get("sector")!.id }, data: { provenance: "UNKNOWN" } })],
    ["unreviewed normalized", async (fixture: Awaited<ReturnType<typeof createFixture>>) => prisma.startupFact.update({ where: { id: fixture.startupFactRows.get("sector")!.id }, data: { provenance: "NORMALIZED", derivationRule: "SYNTHETIC_NORMALIZATION_V1", derivationNote: "Synthetic derivation lacks curator review.", curatorReviewedAt: null } })],
    ["unreviewed inferred", async (fixture: Awaited<ReturnType<typeof createFixture>>) => prisma.startupFact.update({ where: { id: fixture.startupFactRows.get("sector")!.id }, data: { provenance: "INFERRED", derivationRule: null, derivationNote: "Synthetic inference lacks curator review.", curatorReviewedAt: null } })],
  ])("rejects %s directory claims when regenerating personalization", async (_label, mutate) => {
    const fixture = await createFixture();
    await mutate(fixture);
    await expect(createEmailDraft(fixture.founder.id, fixture.matchResultId)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.emailDraft.count()).toBe(0);
  });

  it("uses a restrained fallback when matched background has no skill or experience records", async () => {
    const fixture = await createFixture({ sparse: true });
    const draft = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    expect(draft.body).toContain("possible connection with my confirmed professional profile");
    expect(draft.personalization.profileFacts).toEqual([{ recordId: fixture.profile.id, recordType: "SUMMARY", label: "Confirmed professional summary", value: "analytics" }]);
    expect(draft.personalization.unavailableSignals.some((signal) => signal.includes("Confirmed skills"))).toBe(true);
  });

  it("rejects invalid, foreign, and stale match results", async () => {
    const fixture = await createFixture();
    await expect(createEmailDraft(fixture.founder.id, "missing-match-result")).rejects.toMatchObject({ status: 404 });
    const other = await prisma.user.create({ data: { id: "synthetic-other-email-user" } });
    const sourceResult = await prisma.matchResult.findUniqueOrThrow({ where: { id: fixture.matchResultId } });
    const foreignRun = await prisma.matchRun.create({ data: {
      userId: other.id, profileId: fixture.profile.id, algorithmVersion: "synthetic",
      profileSnapshotJson: "{}",
    } });
    const foreignResult = await prisma.matchResult.create({ data: {
      matchRunId: foreignRun.id, founderId: fixture.founder.id, score: sourceResult.score,
      explanationJson: sourceResult.explanationJson,
    } });
    await expect(createEmailDraft(fixture.founder.id, foreignResult.id)).rejects.toMatchObject({ status: 404 });
    await prisma.professionalProfile.update({ where: { id: fixture.profile.id }, data: { summary: "Changed after match" } });
    await expect(createEmailDraft(fixture.founder.id, fixture.matchResultId)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.emailDraft.count()).toBe(0);
  });

  it("requires a currently confirmed profile even if an old match result exists", async () => {
    const fixture = await createFixture();
    await prisma.resumeDocument.update({ where: { id: fixture.resume.id }, data: { profileConfirmedAt: null } });
    await expect(createEmailDraft(fixture.founder.id, fixture.matchResultId)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.emailDraft.count()).toBe(0);
  });

  it("saves edits while preserving the original generated text and supports a new revision", async () => {
    const fixture = await createFixture();
    const original = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    const edited = await saveEmailDraft(original.id, { subject: "A personal question", body: "Hello Synthetic Founder,\n\nMy edited message.\n\nBest,\nVishal" });
    expect(edited.subject).toBe("A personal question");
    expect(edited.personalization.generatedContent.subject).toBe(original.subject);
    const regenerated = await regenerateEmailDraft(edited.id);
    expect(regenerated.id).not.toBe(edited.id);
    expect(regenerated.personalization.revisionNumber).toBe(2);
    const history = await prisma.emailDraft.findMany({ where: { matchResultId: fixture.matchResultId }, orderBy: { createdAt: "asc" } });
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ id: original.id, subject: "A personal question", body: "Hello Synthetic Founder,\n\nMy edited message.\n\nBest,\nVishal" });
    expect(history[1].subject).toBe(original.subject);
  });

  it("loads only owned saved versions and exposes current eligibility state", async () => {
    const fixture = await createFixture();
    const draft = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    const workspace = await loadDraftWorkspace(fixture.founder.id, fixture.matchResultId);
    expect(workspace).toMatchObject({ eligible: true, founderName: "Synthetic Founder", startupName: "Synthetic Analytics", drafts: [{ id: draft.id }] });
    await prisma.founderStartup.update({ where: { id: fixture.relationship.id }, data: { status: "STALE", staleAt: new Date() } });
    const staleWorkspace = await loadDraftWorkspace(fixture.founder.id, fixture.matchResultId);
    expect(staleWorkspace.eligible).toBe(false);
    expect(staleWorkspace.drafts[0].id).toBe(draft.id);
    await expect(createEmailDraft(fixture.founder.id, fixture.matchResultId)).rejects.toBeInstanceOf(EmailDraftError);
  });

  it("checks ownership on draft editing and does not create contacts or sent states", async () => {
    const fixture = await createFixture();
    const draft = await createEmailDraft(fixture.founder.id, fixture.matchResultId);
    const request = new Request(`http://localhost/api/email-drafts/${draft.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject: "Edited subject", body: "Edited body" }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: draft.id }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ draft: { id: draft.id, subject: "Edited subject", body: "Edited body" } });
    const other = await prisma.user.create({ data: { id: "synthetic-other-owner" } });
    await prisma.emailDraft.update({ where: { id: draft.id }, data: { userId: other.id } });
    const foreignEdit = await PATCH(new Request(`http://localhost/api/email-drafts/${draft.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject: "Unauthorized", body: "Unauthorized" }),
    }), { params: Promise.resolve({ id: draft.id }) });
    expect(foreignEdit.status).toBe(404);
    const saved = await prisma.emailDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect(saved.status).toBe("DRAFT");
    expect(saved.generationProvider).toBe("TEMPLATE");
    expect(saved.modelName).toBeNull();
    expect(await prisma.founderContact.count()).toBe(0);
    expect(saved.body).not.toMatch(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i);
  });
});
