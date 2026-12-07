import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  ResumeSuggestionsSchema,
  type ResumeEducationSuggestion,
  type ResumeExperienceSuggestion,
  type ResumeSkillSuggestion,
  type ResumeSuggestions,
} from "./resume-schema";
import { resolveLocalUserId } from "./local-user";
import type { ProfileConfirmation } from "./profile-confirmation-schema";

export class ProfileConfirmationError extends Error {
  constructor(readonly status: 404 | 409 | 422, message: string) {
    super(message);
    this.name = "ProfileConfirmationError";
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
    return "{" + entries.map(([key, child]) => JSON.stringify(key) + ":" + stableJson(child)).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}

function readSuggestions(json: string | null): ResumeSuggestions {
  if (!json) return {};
  try {
    const parsed = ResumeSuggestionsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function suggestionIsFromResume(collection: unknown[] | undefined, candidate: unknown) {
  return collection?.some((suggestion) => stableJson(suggestion) === stableJson(candidate)) ?? false;
}

function verifyAttribution(items: Array<{ sourceSuggestion?: unknown }>, suggestions: unknown[] | undefined, fieldName: string) {
  for (const item of items) {
    if (item.sourceSuggestion && !suggestionIsFromResume(suggestions, item.sourceSuggestion)) {
      throw new ProfileConfirmationError(
        422,
        "A " + fieldName + " entry was marked as resume-derived but does not match this resume's extracted suggestions.",
      );
    }
  }
}

function normalize(value: string | null) {
  return value?.normalize("NFKC").trim().toLowerCase() ?? "";
}

function sameEducation(
  left: { institution: string; qualification: string | null; fieldOfStudy: string | null; startYear: number | null; endYear: number | null },
  right: { institution: string; qualification: string | null; fieldOfStudy: string | null; startYear: number | null; endYear: number | null },
) {
  return normalize(left.institution) === normalize(right.institution) &&
    normalize(left.qualification) === normalize(right.qualification) &&
    normalize(left.fieldOfStudy) === normalize(right.fieldOfStudy) &&
    left.startYear === right.startYear && left.endYear === right.endYear;
}

function sameExperience(
  left: { organization: string; role: string; description: string | null; startYear: number | null; endYear: number | null },
  right: { organization: string; role: string; description: string | null; startYear: number | null; endYear: number | null },
) {
  return normalize(left.organization) === normalize(right.organization) &&
    normalize(left.role) === normalize(right.role) &&
    normalize(left.description) === normalize(right.description) &&
    left.startYear === right.startYear && left.endYear === right.endYear;
}

function ensureOwnedRecordIds<T extends { recordId?: string }>(
  items: T[],
  records: Array<{ id: string }>,
  entityName: string,
) {
  const availableIds = new Set(records.map((record) => record.id));
  if (items.some((item) => item.recordId && !availableIds.has(item.recordId))) {
    throw new ProfileConfirmationError(422, "An " + entityName + " entry does not belong to this profile.");
  }
}

function hasAnyProfileValue(input: ProfileConfirmation) {
  return Boolean(input.summary?.trim() || input.interests?.trim()) ||
    input.skills.length > 0 || input.education.length > 0 || input.experience.length > 0;
}

export async function confirmResumeProfile(resumeId: string, input: ProfileConfirmation) {
  const userId = await resolveLocalUserId();

  return prisma.$transaction(async (transaction) => {
    const resume = await transaction.resumeDocument.findFirst({
      where: { id: resumeId, userId },
      select: {
        id: true,
        extractionStatus: true,
        extractedProfileJson: true,
        profileConfirmedAt: true,
      },
    });
    if (!resume) throw new ProfileConfirmationError(404, "Resume not found.");
    if (resume.extractionStatus !== "EXTRACTED" && resume.extractionStatus !== "NO_USABLE_TEXT") {
      throw new ProfileConfirmationError(409, "This resume is not ready for profile review.");
    }

    const suggestions = readSuggestions(resume.extractedProfileJson);
    verifyAttribution(input.skills, suggestions.skills as ResumeSkillSuggestion[] | undefined, "skill");
    verifyAttribution(input.education, suggestions.education as ResumeEducationSuggestion[] | undefined, "education");
    verifyAttribution(input.experience, suggestions.experience as ResumeExperienceSuggestion[] | undefined, "experience");

    const existingProfile = await transaction.professionalProfile.findUnique({
      where: { userId },
      include: { skills: true, education: true, experiences: true },
    });

    if (resume.extractionStatus === "NO_USABLE_TEXT" && !existingProfile && !hasAnyProfileValue(input)) {
      throw new ProfileConfirmationError(
        422,
        "No usable text was extracted. Add at least one profile detail before confirming.",
      );
    }

    ensureOwnedRecordIds(input.skills, existingProfile?.skills ?? [], "skill");
    ensureOwnedRecordIds(input.education, existingProfile?.education ?? [], "education");
    ensureOwnedRecordIds(input.experience, existingProfile?.experiences ?? [], "experience");

    const confirmedAt = new Date();
    const profile = await transaction.professionalProfile.upsert({
      where: { userId },
      create: { userId, summary: input.summary, interests: input.interests },
      update: { summary: input.summary, interests: input.interests },
      select: { id: true },
    });

    const existingSkills = existingProfile?.skills ?? [];
    const skillPlans = input.skills.map((item) => ({
      item,
      existing: item.recordId
        ? existingSkills.find((record) => record.id === item.recordId)
        : existingSkills.find((record) => normalize(record.name) === normalize(item.name)),
    }));
    const retainedSkillIds = skillPlans.flatMap(({ existing }) => existing ? [existing.id] : []);
    await deleteOmittedRecords(transaction, "profileSkill", profile.id, retainedSkillIds);
    for (const { item, existing } of skillPlans) {
      const data = { name: item.name, level: item.level, confirmedAt };
      if (existing) {
        await transaction.profileSkill.update({ where: { id: existing.id }, data });
      } else {
        await transaction.profileSkill.create({
          data: {
            profileId: profile.id,
            sourceResumeId: item.sourceSuggestion ? resume.id : null,
            ...data,
          },
        });
      }
    }

    const existingEducation = existingProfile?.education ?? [];
    const educationPlans = input.education.map((item) => ({
      item,
      existing: item.recordId
        ? existingEducation.find((record) => record.id === item.recordId)
        : existingEducation.find((record) => sameEducation(record, item)),
    }));
    const retainedEducationIds = educationPlans.flatMap(({ existing }) => existing ? [existing.id] : []);
    await deleteOmittedRecords(transaction, "profileEducation", profile.id, retainedEducationIds);
    for (const { item, existing } of educationPlans) {
      const data = {
        institution: item.institution,
        qualification: item.qualification,
        fieldOfStudy: item.fieldOfStudy,
        startYear: item.startYear,
        endYear: item.endYear,
        confirmedAt,
      };
      if (existing) {
        await transaction.profileEducation.update({ where: { id: existing.id }, data });
      } else {
        await transaction.profileEducation.create({
          data: {
            profileId: profile.id,
            sourceResumeId: item.sourceSuggestion ? resume.id : null,
            ...data,
          },
        });
      }
    }

    const existingExperiences = existingProfile?.experiences ?? [];
    const experiencePlans = input.experience.map((item) => ({
      item,
      existing: item.recordId
        ? existingExperiences.find((record) => record.id === item.recordId)
        : existingExperiences.find((record) => sameExperience(record, item)),
    }));
    const retainedExperienceIds = experiencePlans.flatMap(({ existing }) => existing ? [existing.id] : []);
    await deleteOmittedRecords(transaction, "profileExperience", profile.id, retainedExperienceIds);
    for (const { item, existing } of experiencePlans) {
      const data = {
        organization: item.organization,
        role: item.role,
        description: item.description,
        startYear: item.startYear,
        endYear: item.endYear,
        confirmedAt,
      };
      if (existing) {
        await transaction.profileExperience.update({ where: { id: existing.id }, data });
      } else {
        await transaction.profileExperience.create({
          data: {
            profileId: profile.id,
            sourceResumeId: item.sourceSuggestion ? resume.id : null,
            ...data,
          },
        });
      }
    }

    await transaction.resumeDocument.update({
      where: { id: resume.id },
      data: { profileConfirmedAt: confirmedAt },
    });

    return { profileId: profile.id, confirmedAt: confirmedAt.toISOString() };
  });
}

async function deleteOmittedRecords(
  transaction: Prisma.TransactionClient,
  model: "profileSkill" | "profileEducation" | "profileExperience",
  profileId: string,
  retainedIds: string[],
) {
  const idFilter = retainedIds.length > 0 ? { notIn: retainedIds } : undefined;
  if (model === "profileSkill") {
    await transaction.profileSkill.deleteMany({ where: { profileId, ...(idFilter ? { id: idFilter } : {}) } });
  } else if (model === "profileEducation") {
    await transaction.profileEducation.deleteMany({ where: { profileId, ...(idFilter ? { id: idFilter } : {}) } });
  } else {
    await transaction.profileExperience.deleteMany({ where: { profileId, ...(idFilter ? { id: idFilter } : {}) } });
  }
}
