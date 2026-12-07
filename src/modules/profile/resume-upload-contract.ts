import { z } from "zod";
import { ResumeSuggestionsSchema } from "./resume-schema";

export const MAX_RESUME_UPLOAD_BYTES = 5 * 1024 * 1024;

export const ResumeUploadResponseSchema = z.object({
  id: z.string().min(1).max(64),
  status: z.enum(["EXTRACTED", "NO_USABLE_TEXT"]),
  suggestions: ResumeSuggestionsSchema,
  message: z.string().max(300).optional(),
}).strict();

export const ResumeUploadErrorResponseSchema = z.object({
  error: z.string().trim().min(1).max(300),
}).strict();

export type ResumeUploadResponse = z.infer<typeof ResumeUploadResponseSchema>;
