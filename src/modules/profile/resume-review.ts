import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "./local-user";
import { ResumeSuggestionsSchema, type ResumeSuggestions } from "./resume-schema";

export async function loadResumeReview(resumeId: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(resumeId)) return null;

  const userId = await resolveLocalUserId();
  const resume = await prisma.resumeDocument.findFirst({
    where: { id: resumeId, userId },
    select: {
      id: true,
      originalFileName: true,
      mimeType: true,
      sizeBytes: true,
      extractionStatus: true,
      extractedProfileJson: true,
      profileConfirmedAt: true,
      reviewedAt: true,
      createdAt: true,
    },
  });
  if (!resume) return null;

  let suggestions: ResumeSuggestions = {};
  let suggestionsAvailable = false;
  if (resume.extractedProfileJson) {
    try {
      const parsed = ResumeSuggestionsSchema.safeParse(JSON.parse(resume.extractedProfileJson));
      if (parsed.success) {
        suggestions = parsed.data;
        suggestionsAvailable = true;
      }
    } catch {
      suggestionsAvailable = false;
    }
  }

  const profile = await prisma.professionalProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      summary: true,
      targetRole: true,
      interests: true,
      skills: {
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, level: true },
      },
      education: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          institution: true,
          qualification: true,
          fieldOfStudy: true,
          startYear: true,
          endYear: true,
        },
      },
      experiences: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          organization: true,
          role: true,
          description: true,
          startYear: true,
          endYear: true,
        },
      },
    },
  });

  return {
    resume: {
      id: resume.id,
      originalFileName: resume.originalFileName,
      mimeType: resume.mimeType,
      sizeBytes: resume.sizeBytes,
      extractionStatus: resume.extractionStatus,
      profileConfirmedAt: resume.profileConfirmedAt?.toISOString() ?? null,
      reviewedAt: resume.reviewedAt?.toISOString() ?? null,
      createdAt: resume.createdAt.toISOString(),
    },
    suggestions,
    suggestionsAvailable,
    profile,
  };
}
