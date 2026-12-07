import { z } from "zod";
import { evidenceSnapshotSchema } from "@/modules/matching/matching-schema";

const text = z.string().trim().min(1).max(8_000);
export const EMAIL_DRAFT_STATUSES = ["DRAFT", "APPROVED", "SENT", "REPLIED", "FOLLOW_UP", "CLOSED"] as const;

export const draftGenerationRequestSchema = z.object({
  matchResultId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
}).strict();

export const draftEditSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(8_000),
}).strict();

const relationshipEvidenceSchema = z.object({
  evidenceId: z.string().min(1),
  excerpt: text,
  locator: z.string().nullable(),
  sourceId: z.string().min(1),
  sourceTitle: text,
  sourceUrl: z.string().url(),
  sourceAccessedAt: z.string().datetime({ offset: true }),
}).strict();

const profileFactSchema = z.object({
  recordId: z.string().min(1),
  recordType: z.enum(["SKILL", "EXPERIENCE", "EDUCATION", "SUMMARY", "INTERESTS"]),
  label: text,
  value: text,
}).strict();

const matchingSignalSchema = z.object({
  key: z.enum(["skills", "experience", "interests", "summary", "founderRole", "education"]),
  label: text,
  matchedTerms: z.array(text),
  profileRecordIds: z.array(z.string().min(1)),
  factIds: z.array(z.string().min(1)),
}).strict();

export const emailPersonalizationSchema = z.object({
  version: z.literal(1),
  matchResultId: z.string().min(1),
  matchRunId: z.string().min(1),
  revisionNumber: z.number().int().min(1),
  generatedAt: z.string().datetime({ offset: true }),
  opportunity: z.object({
    founderId: z.string().min(1),
    founderName: text,
    startupId: z.string().min(1),
    startupName: text,
    relationshipId: z.string().min(1),
    founderRole: text,
    relationshipEvidence: relationshipEvidenceSchema,
  }).strict(),
  profileFacts: z.array(profileFactSchema),
  directoryFacts: z.array(evidenceSnapshotSchema),
  matchingSignals: z.array(matchingSignalSchema),
  unavailableSignals: z.array(text),
  generatedContent: z.object({ subject: text, body: text }).strict(),
}).strict();

export const emailDraftViewSchema = z.object({
  id: z.string().min(1),
  founderId: z.string().min(1),
  matchResultId: z.string().min(1).nullable(),
  subject: text,
  body: text,
  status: z.enum(EMAIL_DRAFT_STATUSES),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  personalization: emailPersonalizationSchema,
}).strict();

export const emailDraftApiResponseSchema = z.object({ draft: emailDraftViewSchema }).strict();

export const draftWorkspaceSchema = z.object({
  founderId: z.string().min(1),
  founderName: text,
  startupId: z.string().min(1),
  startupName: text,
  matchResultId: z.string().min(1),
  matchRunId: z.string().min(1),
  matchingScore: z.number().int().min(0).max(100),
  eligible: z.boolean(),
  unavailableReason: z.string().max(300).nullable(),
  drafts: z.array(emailDraftViewSchema),
  currentEvidence: z.array(evidenceSnapshotSchema),
  malformedDraftCount: z.number().int().min(0),
}).strict();

export type EmailPersonalization = z.infer<typeof emailPersonalizationSchema>;
export type EmailDraftView = z.infer<typeof emailDraftViewSchema>;
export type DraftWorkspace = z.infer<typeof draftWorkspaceSchema>;
