import { z } from "zod";
import {
  ResumeEducationSuggestionSchema,
  ResumeExperienceSuggestionSchema,
  ResumeSkillSuggestionSchema,
} from "./resume-schema";

const year = z.number().int().min(1900).max(new Date().getFullYear() + 10).nullable();

const provenance = {
  recordId: z.string().min(1).max(64).optional(),
};

function duplicateIndexes<T>(items: T[], key: (item: T) => string) {
  const seen = new Set<string>();
  const duplicateIndexes: number[] = [];
  items.forEach((item, index) => {
    const value = key(item);
    if (seen.has(value)) duplicateIndexes.push(index);
    seen.add(value);
  });
  return duplicateIndexes;
}

function normalized(value: string | null) {
  return value?.normalize("NFKC").trim().toLowerCase() ?? "";
}

const ConfirmationSkillSchema = z.object({
  ...provenance,
  sourceSuggestion: ResumeSkillSuggestionSchema.optional(),
  name: z.string().trim().min(1, "Enter a skill name.").max(100),
  level: z.string().trim().max(80).nullable(),
}).strict().superRefine((value, context) => {
  if (value.recordId && value.sourceSuggestion) {
    context.addIssue({ code: "custom", message: "An existing entry cannot also claim a new resume source." });
  }
});

const ConfirmationEducationSchema = z.object({
  ...provenance,
  sourceSuggestion: ResumeEducationSuggestionSchema.optional(),
  institution: z.string().trim().min(1, "Enter an institution.").max(200),
  qualification: z.string().trim().max(160).nullable(),
  fieldOfStudy: z.string().trim().max(160).nullable(),
  startYear: year,
  endYear: year,
}).strict().superRefine((value, context) => {
  if (value.recordId && value.sourceSuggestion) {
    context.addIssue({ code: "custom", message: "An existing entry cannot also claim a new resume source." });
  }
  if (value.startYear !== null && value.endYear !== null && value.startYear > value.endYear) {
    context.addIssue({ code: "custom", path: ["endYear"], message: "End year must not be before start year." });
  }
});

const ConfirmationExperienceSchema = z.object({
  ...provenance,
  sourceSuggestion: ResumeExperienceSuggestionSchema.optional(),
  organization: z.string().trim().min(1, "Enter an organization.").max(200),
  role: z.string().trim().min(1, "Enter a role.").max(160),
  description: z.string().trim().max(2_000).nullable(),
  startYear: year,
  endYear: year,
}).strict().superRefine((value, context) => {
  if (value.recordId && value.sourceSuggestion) {
    context.addIssue({ code: "custom", message: "An existing entry cannot also claim a new resume source." });
  }
  if (value.startYear !== null && value.endYear !== null && value.startYear > value.endYear) {
    context.addIssue({ code: "custom", path: ["endYear"], message: "End year must not be before start year." });
  }
});

export const ProfileConfirmationSchema = z.object({
  summary: z.string().trim().max(3_000).nullable(),
  interests: z.string().trim().max(1_200).nullable(),
  skills: z.array(ConfirmationSkillSchema).max(50),
  education: z.array(ConfirmationEducationSchema).max(30),
  experience: z.array(ConfirmationExperienceSchema).max(30),
}).strict().superRefine((value, context) => {
  for (const index of duplicateIndexes(value.skills, (item) => normalized(item.name))) {
    context.addIssue({ code: "custom", path: ["skills", index, "name"], message: "Each skill can only appear once." });
  }
  for (const index of duplicateIndexes(value.education, (item) => [
    normalized(item.institution), normalized(item.qualification), normalized(item.fieldOfStudy), item.startYear, item.endYear,
  ].join("|"))) {
    context.addIssue({ code: "custom", path: ["education", index], message: "Duplicate education entries are not allowed." });
  }
  for (const index of duplicateIndexes(value.experience, (item) => [
    normalized(item.organization), normalized(item.role), normalized(item.description), item.startYear, item.endYear,
  ].join("|"))) {
    context.addIssue({ code: "custom", path: ["experience", index], message: "Duplicate experience entries are not allowed." });
  }

  for (const field of ["skills", "education", "experience"] as const) {
    const items = value[field];
    const seenRecordIds = new Set<string>();
    items.forEach((item, index) => {
      if (item.recordId && seenRecordIds.has(item.recordId)) {
        context.addIssue({
          code: "custom",
          path: [field, index, "recordId"],
          message: "An existing profile entry can only be included once.",
        });
      }
      if (item.recordId) seenRecordIds.add(item.recordId);
    });
  }
});

export type ProfileConfirmation = z.infer<typeof ProfileConfirmationSchema>;
