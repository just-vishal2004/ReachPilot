import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "./local-user";

const RESUME_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type ProfilePageState = "NO_RESUME" | "AWAITING_REVIEW" | "REVIEWED_UNCONFIRMED" | "CONFIRMED";

/** Load only the local user's persisted, confirmed profile; never read extraction JSON or storage keys. */
export async function loadProfilePage() {
  const userId = await resolveLocalUserId();
  const [latestResume, confirmedResume] = await Promise.all([
    prisma.resumeDocument.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, originalFileName: true, mimeType: true, sizeBytes: true, extractionStatus: true, createdAt: true, reviewedAt: true, profileConfirmedAt: true },
    }),
    prisma.resumeDocument.findFirst({
      where: { userId, profileConfirmedAt: { not: null } },
      orderBy: { profileConfirmedAt: "desc" },
      select: { id: true, profileConfirmedAt: true },
    }),
  ]);

  const profile = confirmedResume ? await prisma.professionalProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      summary: true,
      interests: true,
      skills: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, level: true } },
      education: { orderBy: { createdAt: "asc" }, select: { id: true, institution: true, qualification: true, fieldOfStudy: true, startYear: true, endYear: true } },
      experiences: { orderBy: { createdAt: "asc" }, select: { id: true, organization: true, role: true, description: true, startYear: true, endYear: true } },
    },
  }) : null;

  const state: ProfilePageState = profile && confirmedResume
    ? "CONFIRMED"
    : latestResume?.reviewedAt
      ? "REVIEWED_UNCONFIRMED"
      : latestResume
        ? "AWAITING_REVIEW"
        : "NO_RESUME";

  return {
    state,
    latestResume: latestResume ? {
      id: latestResume.id,
      originalFileName: latestResume.originalFileName,
      mimeType: latestResume.mimeType,
      sizeBytes: latestResume.sizeBytes,
      extractionStatus: latestResume.extractionStatus,
      createdAt: latestResume.createdAt.toISOString(),
      reviewedAt: latestResume.reviewedAt?.toISOString() ?? null,
      profileConfirmedAt: latestResume.profileConfirmedAt?.toISOString() ?? null,
    } : null,
    confirmedAt: confirmedResume?.profileConfirmedAt?.toISOString() ?? null,
    profile,
  };
}

export class ResumeReviewStateError extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
    this.name = "ResumeReviewStateError";
  }
}

/** Explicitly record that a user reviewed a resume; this does not save profile edits. */
export async function markResumeReviewed(resumeId: string) {
  if (!RESUME_ID.test(resumeId)) throw new ResumeReviewStateError(404, "Resume not found.");
  const userId = await resolveLocalUserId();
  return prisma.$transaction(async (transaction) => {
    const resume = await transaction.resumeDocument.findFirst({
      where: { id: resumeId, userId },
      select: { id: true, extractionStatus: true, reviewedAt: true, profileConfirmedAt: true },
    });
    if (!resume) throw new ResumeReviewStateError(404, "Resume not found.");
    if (resume.profileConfirmedAt) throw new ResumeReviewStateError(409, "This profile is already confirmed.");
    if (resume.extractionStatus !== "EXTRACTED" && resume.extractionStatus !== "NO_USABLE_TEXT") {
      throw new ResumeReviewStateError(409, "This resume is not ready for review.");
    }
    const reviewedAt = resume.reviewedAt ?? new Date();
    if (!resume.reviewedAt) {
      await transaction.resumeDocument.update({ where: { id: resume.id }, data: { reviewedAt } });
    }
    return { resumeId: resume.id, reviewedAt: reviewedAt.toISOString(), status: "REVIEWED_UNCONFIRMED" as const };
  });
}
