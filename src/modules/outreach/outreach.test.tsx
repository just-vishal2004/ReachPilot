import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/components/outreach-actions", () => ({ OutreachActions: () => null }));

import { POST } from "@/app/api/outreach/[draftId]/events/route";
import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import { loadOutreachDashboard, loadOutreachDraft, transitionOutreachDraft } from "./outreach";
import { OutreachView } from "@/app/outreach/outreach-view";
import OutreachDraftPage, { OutreachDraftBody } from "@/app/outreach/drafts/[draftId]/page";
import { saveEmailDraft } from "@/modules/email/drafts";

const dateA = "2026-12-15T12:00:00.000Z";
const dateB = "2026-12-22T12:00:00.000Z";

function personalization(founderId: string, startupId: string) {
  return {
    version: 1,
    matchResultId: "synthetic-match-result",
    matchRunId: "synthetic-match-run",
    revisionNumber: 1,
    generatedAt: "2026-12-01T12:00:00.000Z",
    opportunity: {
      founderId, founderName: "Synthetic Founder", startupId, startupName: "Synthetic Startup",
      relationshipId: "synthetic-founder-startup", founderRole: "Co-founder",
      relationshipEvidence: {
        evidenceId: "synthetic-relationship-evidence", excerpt: "Synthetic evidence for a founder relationship.", locator: "Synthetic fixture",
        sourceId: "synthetic-source", sourceTitle: "Synthetic source", sourceUrl: "https://example.test/founder",
        sourceAccessedAt: "2026-12-01T00:00:00.000Z",
      },
    },
    profileFacts: [], directoryFacts: [], matchingSignals: [], unavailableSignals: [],
    generatedContent: { subject: "A question about Synthetic Startup", body: "Hello Synthetic Founder,\n\nSynthetic draft body.\n\nBest,\n[Your name]" },
  };
}

async function clearDatabase() {
  await prisma.outreachEvent.deleteMany();
  await prisma.emailDraft.deleteMany();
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
  await resolveLocalUserId();
}

async function createDraft(options: { status?: string; userId?: string; subject?: string } = {}) {
  const userId = options.userId ?? await resolveLocalUserId();
  const startup = await prisma.startup.create({ data: { name: "Synthetic Startup" } });
  const founder = await prisma.founder.create({ data: { name: "Synthetic Founder" } });
  const draft = await prisma.emailDraft.create({
    data: {
      userId, founderId: founder.id, subject: options.subject ?? "A question about Synthetic Startup",
      body: "Hello Synthetic Founder,\n\nSynthetic draft body.\n\nBest,\n[Your name]",
      status: options.status ?? "DRAFT", generationProvider: "TEMPLATE", factsUsedJson: JSON.stringify(personalization(founder.id, startup.id)),
    },
  });
  return { userId, founder, startup, draft };
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-outreach-")) throw new Error("Run outreach tests with npm run test:outreach.");
  await prisma.$connect();
});
beforeEach(clearDatabase);
afterAll(async () => prisma.$disconnect());

describe("manual outreach lifecycle", () => {
  it.each([
    ["DRAFT", "CLOSED"],
    ["APPROVED", "CLOSED"],
    ["SENT", "FOLLOW_UP"],
    ["SENT", "CLOSED"],
    ["REPLIED", "CLOSED"],
    ["FOLLOW_UP", "REPLIED"],
    ["FOLLOW_UP", "CLOSED"],
  ] as const)("allows the explicit %s → %s transition", async (currentStatus, nextStatus) => {
    const { draft } = await createDraft({ status: currentStatus });
    const input = nextStatus === "FOLLOW_UP" ? { status: nextStatus, followUpAt: dateA } : { status: nextStatus };
    await expect(transitionOutreachDraft(draft.id, input)).resolves.toMatchObject({ previousStatus: currentStatus, status: nextStatus });
  });

  it("records each valid explicit transition, timestamps, snapshots, and association", async () => {
    const { founder, draft } = await createDraft();
    expect(await prisma.outreachEvent.count()).toBe(0);
    const approved = await transitionOutreachDraft(draft.id, { status: "APPROVED" });
    const sent = await transitionOutreachDraft(draft.id, { status: "SENT" });
    const replied = await transitionOutreachDraft(draft.id, { status: "REPLIED", details: "User-recorded reply note." });
    const followUp = await transitionOutreachDraft(draft.id, { status: "FOLLOW_UP", followUpAt: dateA });
    const rescheduled = await transitionOutreachDraft(draft.id, { status: "FOLLOW_UP", followUpAt: dateB });
    const closed = await transitionOutreachDraft(draft.id, { status: "CLOSED", details: "User closed the record." });
    expect([approved.status, sent.status, replied.status, followUp.status, rescheduled.status, closed.status]).toEqual(["APPROVED", "SENT", "REPLIED", "FOLLOW_UP", "FOLLOW_UP", "CLOSED"]);
    expect(approved.occurredAt).toBeTruthy();
    expect(followUp.followUpAt).toBe(dateA);
    expect(rescheduled.followUpAt).toBe(dateB);
    const row = await prisma.emailDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect(row.status).toBe("CLOSED");
    const events = await prisma.outreachEvent.findMany({ where: { emailDraftId: draft.id }, orderBy: { createdAt: "asc" } });
    expect(events).toHaveLength(6);
    expect(events.every((event) => event.userId === draft.userId && event.founderId === founder.id && event.emailDraftId === draft.id)).toBe(true);
    expect(events[0]).toMatchObject({ eventType: "APPROVED", subjectSnapshot: draft.subject, bodySnapshot: draft.body });
    expect(events[1]).toMatchObject({ eventType: "SENT", subjectSnapshot: draft.subject, bodySnapshot: draft.body });
    expect(events[2].details).toBe("User-recorded reply note.");
  });

  it("rejects invalid transitions and does not fabricate sent or reply events", async () => {
    const { draft } = await createDraft();
    await expect(transitionOutreachDraft(draft.id, { status: "SENT" })).rejects.toMatchObject({ status: 409 });
    await expect(transitionOutreachDraft(draft.id, { status: "REPLIED" })).rejects.toMatchObject({ status: 409 });
    expect(await prisma.outreachEvent.count()).toBe(0);
    expect((await prisma.emailDraft.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    await transitionOutreachDraft(draft.id, { status: "APPROVED" });
    await transitionOutreachDraft(draft.id, { status: "SENT" });
    await transitionOutreachDraft(draft.id, { status: "CLOSED" });
    await expect(transitionOutreachDraft(draft.id, { status: "REPLIED" })).rejects.toMatchObject({ status: 409 });
    const events = await prisma.outreachEvent.findMany({ where: { emailDraftId: draft.id } });
    expect(events.map((event) => event.eventType).sort()).toEqual(["APPROVED", "CLOSED", "SENT"]);
  });

  it("requires and validates follow-up dates", async () => {
    const { draft } = await createDraft({ status: "SENT" });
    await expect(transitionOutreachDraft(draft.id, { status: "FOLLOW_UP" })).rejects.toMatchObject({ status: 422 });
    await expect(transitionOutreachDraft(draft.id, { status: "FOLLOW_UP", followUpAt: "not-a-date" })).rejects.toMatchObject({ status: 422 });
    expect(await prisma.outreachEvent.count()).toBe(0);
  });

  it("checks local-user ownership for state transitions and draft history", async () => {
    const other = await prisma.user.create({ data: { id: "synthetic-outreach-other-user" } });
    const { draft } = await createDraft({ userId: other.id });
    await expect(transitionOutreachDraft(draft.id, { status: "APPROVED" })).rejects.toMatchObject({ status: 404 });
    await expect(loadOutreachDraft(draft.id)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.outreachEvent.count()).toBe(0);
  });

  it("keeps approval and sent snapshots immutable and prevents editing an approved draft", async () => {
    const { draft } = await createDraft();
    await transitionOutreachDraft(draft.id, { status: "APPROVED" });
    await expect(saveEmailDraft(draft.id, { subject: "Changed", body: "Changed" })).rejects.toMatchObject({ status: 409 });
    await transitionOutreachDraft(draft.id, { status: "SENT" });
    const before = await prisma.outreachEvent.findMany({ where: { emailDraftId: draft.id }, orderBy: { createdAt: "asc" } });
    await prisma.emailDraft.update({ where: { id: draft.id }, data: { subject: "Synthetic direct database edit after send", body: "New body" } });
    const after = await prisma.outreachEvent.findMany({ where: { emailDraftId: draft.id }, orderBy: { createdAt: "asc" } });
    expect(after.map((event) => [event.subjectSnapshot, event.bodySnapshot])).toEqual(before.map((event) => [event.subjectSnapshot, event.bodySnapshot]));
    expect(after[1].subjectSnapshot).toBe(draft.subject);
  });

  it("rolls back the event if updating current status fails", async () => {
    const { draft } = await createDraft();
    await prisma.$executeRawUnsafe("CREATE TRIGGER outreach_test_fail_status BEFORE UPDATE OF status ON EmailDraft BEGIN SELECT RAISE(ABORT, 'synthetic transaction failure'); END");
    try {
      await expect(transitionOutreachDraft(draft.id, { status: "APPROVED" })).rejects.toThrow();
      expect(await prisma.outreachEvent.count({ where: { emailDraftId: draft.id } })).toBe(0);
      expect((await prisma.emailDraft.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS outreach_test_fail_status");
    }
  });

  it("serves status/search filters, follow-up dates, event history, and real empty states", async () => {
    const first = await createDraft({ subject: "Question about synthetic analytics" });
    await transitionOutreachDraft(first.draft.id, { status: "APPROVED" });
    await transitionOutreachDraft(first.draft.id, { status: "SENT" });
    await transitionOutreachDraft(first.draft.id, { status: "FOLLOW_UP", followUpAt: dateA });
    await transitionOutreachDraft(first.draft.id, { status: "FOLLOW_UP", followUpAt: dateB });
    const second = await createDraft({ subject: "Question about synthetic billing" });

    const all = await loadOutreachDashboard();
    expect(all.counts).toMatchObject({ DRAFT: 1, SENT: 0, FOLLOW_UP: 1 });
    expect(all.records.find((item) => item.draftId === first.draft.id)).toMatchObject({ status: "FOLLOW_UP", startupName: "Synthetic Startup", nextFollowUpAt: dateB });
    expect(all.records.find((item) => item.draftId === first.draft.id)?.events).toHaveLength(4);
    const sentOnly = await loadOutreachDashboard({ status: "SENT" });
    expect(sentOnly.records.map((item) => item.draftId)).toEqual([]); // The first record has moved on from SENT.
    const billing = await loadOutreachDashboard({ search: "billing" });
    expect(billing.records.map((item) => item.draftId)).toEqual([second.draft.id]);
    const noMatch = await loadOutreachDashboard({ search: "does-not-exist" });
    expect(noMatch.records).toEqual([]);
    await clearDatabase();
    const emptyMarkup = renderToStaticMarkup(<OutreachView data={await loadOutreachDashboard()} />);
    expect(emptyMarkup).toContain("Your outreach log starts with a draft.");
    const filteredMarkup = renderToStaticMarkup(<OutreachView data={noMatch} />);
    expect(filteredMarkup).toContain("Nothing matches these filters.");
  });

  it("records an explicit transition through the route and returns unavailable drafts as not found", async () => {
    const { draft } = await createDraft();
    const response = await POST(new Request(`http://localhost/api/outreach/${draft.id}/events`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "APPROVED" }),
    }), { params: Promise.resolve({ draftId: draft.id }) });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ draftId: draft.id, previousStatus: "DRAFT", status: "APPROVED" });
    const sent = await POST(new Request(`http://localhost/api/outreach/${draft.id}/events`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "SENT" }),
    }), { params: Promise.resolve({ draftId: draft.id }) });
    expect(sent.status).toBe(201);
    const invalid = await POST(new Request(`http://localhost/api/outreach/${draft.id}/events`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "SENT" }),
    }), { params: Promise.resolve({ draftId: draft.id }) });
    expect(invalid.status).toBe(409);
    const draftView = await loadOutreachDraft(draft.id);
    expect(draftView.draft.status).toBe("SENT");
    expect(draftView.events).toHaveLength(2);
  });

  it("renders a saved owned draft with its actual evidence and audit history", async () => {
    const { draft } = await createDraft();
    await transitionOutreachDraft(draft.id, { status: "APPROVED" });
    const record = await loadOutreachDraft(draft.id);
    const markup = renderToStaticMarkup(<OutreachDraftBody record={record} />);
    expect(markup).toContain("Synthetic Founder");
    expect(markup).toContain("Synthetic Startup");
    expect(markup).toContain("Synthetic evidence for a founder relationship.");
    expect(markup).toContain("Message snapshot");
    expect(OutreachDraftPage({ params: Promise.resolve({ draftId: draft.id }), searchParams: Promise.resolve({}) })).toBeTruthy();
  });
});
