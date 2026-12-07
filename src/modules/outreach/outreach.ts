import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import { emailPersonalizationSchema, emailDraftViewSchema, type EmailDraftView } from "@/modules/email/email-draft-schema";
import {
  outreachDashboardSchema,
  outreachEventViewSchema,
  outreachStatusSchema,
  outreachTransitionRequestSchema,
  type OutreachDashboard,
  type OutreachStatus,
} from "./outreach-schema";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export class OutreachError extends Error {
  constructor(readonly status: 404 | 409 | 422, message: string) {
    super(message);
    this.name = "OutreachError";
  }
}

const ALLOWED_TRANSITIONS: Record<OutreachStatus, OutreachStatus[]> = {
  DRAFT: ["APPROVED", "CLOSED"],
  APPROVED: ["SENT", "CLOSED"],
  SENT: ["REPLIED", "FOLLOW_UP", "CLOSED"],
  REPLIED: ["FOLLOW_UP", "CLOSED"],
  FOLLOW_UP: ["FOLLOW_UP", "REPLIED", "CLOSED"],
  CLOSED: [],
};

function safeJson(value: string) {
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

export async function transitionOutreachDraft(
  draftId: string,
  rawInput: unknown,
) {
  if (!ID.test(draftId)) throw new OutreachError(404, "Outreach draft not found.");
  const parsedInput = outreachTransitionRequestSchema.safeParse(rawInput);
  if (!parsedInput.success) throw new OutreachError(422, "Check the status action and any follow-up date.");
  const input = parsedInput.data;
  const userId = await resolveLocalUserId();
  return prisma.$transaction(async (transaction) => {
    const draft = await transaction.emailDraft.findFirst({
      where: { id: draftId, userId },
      select: { id: true, userId: true, founderId: true, subject: true, body: true, status: true },
    });
    if (!draft) throw new OutreachError(404, "Outreach draft not found.");
    const currentStatus = outreachStatusSchema.safeParse(draft.status);
    if (!currentStatus.success) throw new OutreachError(409, "This draft has an unsupported saved status and needs review.");
    if (!ALLOWED_TRANSITIONS[currentStatus.data].includes(input.status)) {
      throw new OutreachError(409, `Cannot move this outreach record from ${currentStatus.data} to ${input.status}.`);
    }
    if (input.status === "FOLLOW_UP" && !input.followUpAt) throw new OutreachError(422, "Choose a follow-up date.");
    const occurredAt = new Date();
    const followUpAt = input.followUpAt ? new Date(input.followUpAt) : null;
    if (followUpAt && !Number.isFinite(followUpAt.getTime())) throw new OutreachError(422, "The follow-up date is invalid.");
    const snapshot = input.status === "APPROVED" || input.status === "SENT";
    const event = await transaction.outreachEvent.create({
      data: {
        userId,
        founderId: draft.founderId,
        emailDraftId: draft.id,
        eventType: input.status,
        details: input.details?.trim() || null,
        followUpAt,
        subjectSnapshot: snapshot ? draft.subject : null,
        bodySnapshot: snapshot ? draft.body : null,
        createdAt: occurredAt,
      },
      select: { id: true, createdAt: true, followUpAt: true },
    });
    await transaction.emailDraft.update({ where: { id: draft.id }, data: { status: input.status } });
    return {
      eventId: event.id,
      draftId: draft.id,
      previousStatus: currentStatus.data,
      status: input.status,
      occurredAt: event.createdAt.toISOString(),
      followUpAt: event.followUpAt?.toISOString() ?? null,
    };
  });
}

type DraftRow = {
  id: string; userId: string; founderId: string; matchResultId: string | null; subject: string; body: string;
  status: string; factsUsedJson: string; createdAt: Date; updatedAt: Date;
  founder: { id: string; name: string };
  events: Array<{ id: string; eventType: string; details: string | null; followUpAt: Date | null; subjectSnapshot: string | null; bodySnapshot: string | null; createdAt: Date }>;
};

function presentDraft(row: DraftRow): { draft: EmailDraftView; events: ReturnType<typeof outreachEventViewSchema.parse>[] } | null {
  const personalization = emailPersonalizationSchema.safeParse(safeJson(row.factsUsedJson));
  if (!personalization.success || personalization.data.opportunity.founderId !== row.founderId) return null;
  const draft = emailDraftViewSchema.safeParse({
    id: row.id,
    founderId: row.founderId,
    matchResultId: row.matchResultId,
    subject: row.subject,
    body: row.body,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    personalization: personalization.data,
  });
  if (!draft.success) return null;
  const events = row.events.map((event) => outreachEventViewSchema.safeParse({
    id: event.id,
    eventType: event.eventType,
    details: event.details,
    followUpAt: event.followUpAt?.toISOString() ?? null,
    subjectSnapshot: event.subjectSnapshot,
    bodySnapshot: event.bodySnapshot,
    createdAt: event.createdAt.toISOString(),
  })).filter((event) => event.success).map((event) => event.data);
  return { draft: draft.data, events };
}

export async function loadOutreachDashboard(filters: { status?: string | null; search?: string | null } = {}): Promise<OutreachDashboard> {
  const userId = await resolveLocalUserId();
  const rows = await prisma.emailDraft.findMany({
    where: { userId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    include: {
      founder: { select: { id: true, name: true } },
      events: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
    },
  }) as DraftRow[];
  const counts: Record<OutreachStatus, number> = { DRAFT: 0, APPROVED: 0, SENT: 0, REPLIED: 0, FOLLOW_UP: 0, CLOSED: 0 };
  const records: OutreachDashboard["records"] = [];
  let malformedCount = 0;
  for (const row of rows) {
    const presented = presentDraft(row);
    if (!presented) { malformedCount += 1; continue; }
    counts[presented.draft.status] += 1;
    const opportunity = presented.draft.personalization.opportunity;
    const latestEvent = presented.events[0];
    const currentFollowUp = presented.draft.status === "FOLLOW_UP"
      ? presented.events.find((event) => event.eventType === "FOLLOW_UP" && event.followUpAt)
      : undefined;
    const founderName = presented.draft.personalization.opportunity.founderName;
    records.push({
      draftId: row.id,
      status: presented.draft.status,
      founderId: row.founderId,
      founderName,
      startupId: opportunity.startupId,
      startupName: opportunity.startupName,
      subject: row.subject,
      draftUrl: `/outreach/drafts/${encodeURIComponent(row.id)}`,
      founderUrl: ID.test(opportunity.startupId)
        ? `/founders/${encodeURIComponent(row.founderId)}?startupId=${encodeURIComponent(opportunity.startupId)}`
        : `/founders/${encodeURIComponent(row.founderId)}`,
      updatedAt: row.updatedAt.toISOString(),
      lastActivityAt: latestEvent?.createdAt ?? row.updatedAt.toISOString(),
      nextFollowUpAt: currentFollowUp?.followUpAt ?? null,
      events: presented.events,
    });
  }
  const statusParse = filters.status ? outreachStatusSchema.safeParse(filters.status) : null;
  const statusFilter = statusParse?.success ? statusParse.data : null;
  const search = (filters.search ?? "").trim().slice(0, 120);
  const needle = search.toLocaleLowerCase("en-IN");
  const visibleRecords = records.filter((record) => {
    if (statusFilter && record.status !== statusFilter) return false;
    return !needle || [record.founderName, record.startupName ?? "", record.subject].some((item) => item.toLocaleLowerCase("en-IN").includes(needle));
  });
  return outreachDashboardSchema.parse({ statusFilter, search, malformedCount, counts, records: visibleRecords });
}

export async function loadOutreachDraft(draftId: string) {
  if (!ID.test(draftId)) throw new OutreachError(404, "Outreach draft not found.");
  const userId = await resolveLocalUserId();
  const row = await prisma.emailDraft.findFirst({
    where: { id: draftId, userId },
    include: {
      founder: { select: { id: true, name: true } },
      events: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
    },
  }) as DraftRow | null;
  if (!row) throw new OutreachError(404, "Outreach draft not found.");
  const presented = presentDraft(row);
  if (!presented) throw new OutreachError(409, "This saved draft does not have a valid personalization record.");
  const ownedMatchResult = row.matchResultId
    ? await prisma.matchResult.findFirst({ where: { id: row.matchResultId, founderId: row.founderId, matchRun: { userId } }, select: { id: true } })
    : null;
  return {
    ...presented,
    founderName: presented.draft.personalization.opportunity.founderName,
    startupName: presented.draft.personalization.opportunity.startupName,
    startupId: presented.draft.personalization.opportunity.startupId,
    canEdit: presented.draft.status === "DRAFT" && ownedMatchResult !== null,
    currentMatchResultId: ownedMatchResult?.id ?? null,
  };
}
