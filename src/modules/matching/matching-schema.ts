import { z } from "zod";

export const MATCHING_ALGORITHM_VERSION = "deterministic-v1" as const;
export const MATCH_EXPLANATION_VERSION = 1 as const;
export const MATCH_EXCLUSIONS_VERSION = 1 as const;

export const COMPONENT_WEIGHTS = {
  skills: 30,
  experience: 25,
  interests: 15,
  summary: 15,
  founderRole: 10,
  education: 5,
} as const;

export type MatchComponentKey = keyof typeof COMPONENT_WEIGHTS;

const nonEmpty = z.string().min(1);
const ids = z.array(nonEmpty);

export const evidenceSnapshotSchema = z.object({
  factId: nonEmpty,
  key: nonEmpty,
  value: nonEmpty,
  provenance: z.enum(["SOURCE_STATED", "NORMALIZED", "INFERRED"]),
  derivationRule: z.string().nullable(),
  derivationNote: z.string().nullable(),
  curatorReviewedAt: z.string().datetime({ offset: true }).nullable(),
  evidenceId: nonEmpty,
  excerpt: nonEmpty,
  locator: z.string().nullable(),
  sourceId: nonEmpty,
  sourceTitle: nonEmpty,
  sourceUrl: z.string().url(),
  sourceAccessedAt: z.string().datetime({ offset: true }),
}).strict();

export const relationshipEvidenceSnapshotSchema = z.object({
  evidenceId: nonEmpty,
  excerpt: nonEmpty,
  locator: z.string().nullable(),
  sourceId: nonEmpty,
  sourceTitle: nonEmpty,
  sourceUrl: z.string().url(),
  sourceAccessedAt: z.string().datetime({ offset: true }),
}).strict();

export const matchComponentSchema = z.object({
  weight: z.number().int().min(0).max(100),
  active: z.boolean(),
  matchedFraction: z.number().min(0).max(1).nullable(),
  profileTerms: z.array(nonEmpty),
  directoryTerms: z.array(nonEmpty),
  matchedTerms: z.array(nonEmpty),
  profileRecordIds: ids,
  factIds: ids,
}).strict().superRefine((component, context) => {
  if (component.active !== (component.matchedFraction !== null)) {
    context.addIssue({ code: "custom", path: ["matchedFraction"], message: "Active components require a fraction; inactive components must use null." });
  }
});

export const matchExplanationSchema = z.object({
  version: z.literal(MATCH_EXPLANATION_VERSION),
  algorithmVersion: z.literal(MATCHING_ALGORITHM_VERSION),
  score: z.number().int().min(0).max(100),
  evidenceCoverage: z.number().min(0).max(1),
  components: z.object({
    skills: matchComponentSchema,
    experience: matchComponentSchema,
    interests: matchComponentSchema,
    summary: matchComponentSchema,
    founderRole: matchComponentSchema,
    education: matchComponentSchema,
  }).strict(),
  profileSnapshot: z.object({
    profileId: nonEmpty,
    summary: z.string().nullable(),
    interests: z.string().nullable(),
    skillIds: ids,
    experienceIds: ids,
    educationIds: ids,
  }).strict(),
  selectedOpportunity: z.object({
    founderId: nonEmpty,
    founderName: nonEmpty,
    startupId: nonEmpty,
    startupName: nonEmpty,
    founderStartupId: nonEmpty,
    founderRole: nonEmpty,
  }).strict(),
  relationshipEvidence: relationshipEvidenceSnapshotSchema,
  supportingFacts: z.array(evidenceSnapshotSchema),
  missingProfileSignals: ids,
  ignoredFacts: z.array(z.object({ factId: nonEmpty, key: nonEmpty, reason: nonEmpty }).strict()),
  relationshipReviewLimitation: z.literal("Evidence linkage supports this role claim; the relationship model does not store curator review status."),
}).strict();

export const matchExclusionSchema = z.object({
  founderId: nonEmpty.nullable(),
  startupId: nonEmpty.nullable(),
  founderStartupId: nonEmpty.nullable(),
  reason: z.enum([
    "ARCHIVED_STARTUP",
    "MISSING_OR_UNSUPPORTED_STARTUP_NAME",
    "MISSING_OR_UNSUPPORTED_COUNTRY",
    "COUNTRY_NOT_INDIA",
    "MISSING_OR_UNSUPPORTED_HEADQUARTERS",
    "UNRESOLVED_REQUIRED_STARTUP_FACT_CONFLICT",
    "ARCHIVED_FOUNDER",
    "MISSING_OR_UNSUPPORTED_FOUNDER_NAME",
    "UNRESOLVED_FOUNDER_NAME_CONFLICT",
    "STALE_OR_CONFLICTED_RELATIONSHIP",
    "MISSING_RELATIONSHIP_ROLE",
    "MISSING_OR_UNSUPPORTED_RELATIONSHIP_EVIDENCE",
    "UNRESOLVED_RELATIONSHIP_CONFLICT",
    "NO_USABLE_COMPARISON_SIGNALS",
    "ZERO_OVERLAP",
    "NO_FOUNDER_RELATIONSHIP",
    "STARTUP_WITHOUT_FOUNDER_RELATIONSHIP",
  ]),
  detail: nonEmpty,
  relatedFactIds: ids,
  relatedEvidenceIds: ids,
}).strict();

export const matchExclusionsSchema = z.object({
  version: z.literal(MATCH_EXCLUSIONS_VERSION),
  algorithmVersion: z.literal(MATCHING_ALGORITHM_VERSION),
  exclusions: z.array(matchExclusionSchema),
}).strict();

export const profileMatchSnapshotSchema = z.object({
  version: z.literal(1),
  profileId: nonEmpty,
  summary: z.string().nullable(),
  interests: z.string().nullable(),
  skills: z.array(z.object({ id: nonEmpty, name: nonEmpty, level: z.string().nullable() }).strict()),
  experiences: z.array(z.object({
    id: nonEmpty,
    organization: nonEmpty,
    role: nonEmpty,
    description: z.string().nullable(),
    startYear: z.number().int().nullable(),
    endYear: z.number().int().nullable(),
  }).strict()),
  education: z.array(z.object({
    id: nonEmpty,
    institution: nonEmpty,
    qualification: z.string().nullable(),
    fieldOfStudy: z.string().nullable(),
    startYear: z.number().int().nullable(),
    endYear: z.number().int().nullable(),
  }).strict()),
}).strict();

export type MatchExplanation = z.infer<typeof matchExplanationSchema>;
export type MatchExclusion = z.infer<typeof matchExclusionSchema>;
export type MatchExclusions = z.infer<typeof matchExclusionsSchema>;
export type ProfileMatchSnapshot = z.infer<typeof profileMatchSnapshotSchema>;
