import { z } from "zod";
import { EMAIL_DRAFT_STATUSES } from "@/modules/email/email-draft-schema";

export const outreachStatusSchema = z.enum(EMAIL_DRAFT_STATUSES);
export type OutreachStatus = z.infer<typeof outreachStatusSchema>;

export const outreachTransitionRequestSchema = z.object({
  status: z.enum(["APPROVED", "SENT", "REPLIED", "FOLLOW_UP", "CLOSED"]),
  details: z.string().trim().max(1000).optional(),
  followUpAt: z.string().datetime({ offset: true }).optional(),
}).strict().superRefine((input, context) => {
  if (input.status === "FOLLOW_UP" && !input.followUpAt) {
    context.addIssue({ code: "custom", path: ["followUpAt"], message: "Choose a follow-up date." });
  }
  if (input.status !== "FOLLOW_UP" && input.followUpAt) {
    context.addIssue({ code: "custom", path: ["followUpAt"], message: "A follow-up date is only valid for a follow-up action." });
  }
});

export const outreachTransitionResponseSchema = z.object({
  eventId: z.string().min(1),
  draftId: z.string().min(1),
  previousStatus: outreachStatusSchema,
  status: outreachStatusSchema,
  occurredAt: z.string().datetime({ offset: true }),
  followUpAt: z.string().datetime({ offset: true }).nullable(),
}).strict();

export const outreachEventViewSchema = z.object({
  id: z.string().min(1),
  eventType: z.string().min(1).max(80),
  details: z.string().max(1000).nullable(),
  followUpAt: z.string().datetime({ offset: true }).nullable(),
  subjectSnapshot: z.string().max(200).nullable(),
  bodySnapshot: z.string().max(8000).nullable(),
  createdAt: z.string().datetime({ offset: true }),
}).strict();

export const outreachRecordSchema = z.object({
  draftId: z.string().min(1),
  status: outreachStatusSchema,
  founderId: z.string().min(1),
  founderName: z.string().min(1).max(300),
  startupId: z.string().min(1).nullable(),
  startupName: z.string().min(1).max(300).nullable(),
  subject: z.string().min(1).max(200),
  draftUrl: z.string().min(1),
  founderUrl: z.string().min(1).nullable(),
  updatedAt: z.string().datetime({ offset: true }),
  lastActivityAt: z.string().datetime({ offset: true }),
  nextFollowUpAt: z.string().datetime({ offset: true }).nullable(),
  events: z.array(outreachEventViewSchema),
}).strict();

export const outreachDashboardSchema = z.object({
  statusFilter: outreachStatusSchema.nullable(),
  search: z.string().max(120),
  malformedCount: z.number().int().min(0),
  counts: z.record(outreachStatusSchema, z.number().int().min(0)),
  records: z.array(outreachRecordSchema),
}).strict();

export type OutreachRecord = z.infer<typeof outreachRecordSchema>;
export type OutreachDashboard = z.infer<typeof outreachDashboardSchema>;
