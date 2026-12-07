import { z } from "zod";

const currentYear = new Date().getFullYear();
const earliestYear = 1900;
const latestYear = currentYear + 10;

const yearRange = {
  startYear: z.number().int().min(earliestYear).max(latestYear).optional(),
  endYear: z.number().int().min(earliestYear).max(latestYear).optional(),
};

function validateYearOrder(
  value: { startYear?: number; endYear?: number },
  context: z.RefinementCtx,
) {
  if (value.startYear !== undefined && value.endYear !== undefined && value.startYear > value.endYear) {
    context.addIssue({
      code: "custom",
      path: ["endYear"],
      message: "End year must be the same as or later than start year.",
    });
  }
}

function hasTextSuggestion(value: Record<string, unknown>) {
  return Object.values(value).some((field) => typeof field === "string" && field.trim().length > 0);
}

export const ResumeSkillSuggestionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  level: z.string().trim().min(1).max(80).optional(),
}).strict();

export const ResumeEducationSuggestionSchema = z.object({
  sourceText: z.string().trim().min(1).max(5_000).optional(),
  institution: z.string().trim().min(1).max(200).optional(),
  qualification: z.string().trim().min(1).max(160).optional(),
  fieldOfStudy: z.string().trim().min(1).max(160).optional(),
  ...yearRange,
}).strict().superRefine((value, context) => {
  validateYearOrder(value, context);
  if (!hasTextSuggestion(value)) {
    context.addIssue({
      code: "custom",
      message: "An education suggestion needs at least one text field.",
    });
  }
});

export const ResumeExperienceSuggestionSchema = z.object({
  sourceText: z.string().trim().min(1).max(5_000).optional(),
  organization: z.string().trim().min(1).max(200).optional(),
  role: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().min(1).max(2_000).optional(),
  ...yearRange,
}).strict().superRefine((value, context) => {
  validateYearOrder(value, context);
  if (!hasTextSuggestion(value)) {
    context.addIssue({
      code: "custom",
      message: "An experience suggestion needs at least one text field.",
    });
  }
});

/**
 * Optional, unconfirmed profile suggestions extracted from a resume.
 * An empty object is valid; extraction must never fill unknown fields with guesses.
 */
export const ResumeSuggestionsSchema = z.object({
  summary: z.string().trim().min(1).max(3_000).optional(),
  interests: z.string().trim().min(1).max(1_200).optional(),
  skills: z.array(ResumeSkillSuggestionSchema).max(50).optional(),
  education: z.array(ResumeEducationSuggestionSchema).max(30).optional(),
  experience: z.array(ResumeExperienceSuggestionSchema).max(30).optional(),
}).strict();

export type ResumeSkillSuggestion = z.infer<typeof ResumeSkillSuggestionSchema>;
export type ResumeEducationSuggestion = z.infer<typeof ResumeEducationSuggestionSchema>;
export type ResumeExperienceSuggestion = z.infer<typeof ResumeExperienceSuggestionSchema>;
export type ResumeSuggestions = z.infer<typeof ResumeSuggestionsSchema>;
