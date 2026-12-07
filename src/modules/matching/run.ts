import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import {
  MATCHING_ALGORITHM_VERSION,
  matchExclusionsSchema,
  profileMatchSnapshotSchema,
} from "./matching-schema";
import { scoreFounderMatches, type MatchDirectory, type MatchEvidence, type MatchFact } from "./score";

export class MatchRunError extends Error {
  constructor(readonly status: 404 | 422, message: string) {
    super(message);
    this.name = "MatchRunError";
  }
}

function evidenceFromRelation(value: {
  id: string;
  excerpt: string;
  locator: string | null;
  source: { id: string; title: string; url: string; accessedAt: Date } | null;
} | null): MatchEvidence {
  return value ? { id: value.id, excerpt: value.excerpt, locator: value.locator, source: value.source } : null;
}

function factFromDatabase(fact: {
  id: string;
  key: string;
  value: string;
  status: string;
  provenance: string;
  derivationRule: string | null;
  derivationNote: string | null;
  curatorReviewedAt: Date | null;
  evidence: { id: string; excerpt: string; locator: string | null; source: { id: string; title: string; url: string; accessedAt: Date } | null } | null;
}): MatchFact {
  return { ...fact, evidence: evidenceFromRelation(fact.evidence) };
}

/** Execute and persist one independent deterministic run for the local profile. */
export async function runFounderMatches() {
  const userId = await resolveLocalUserId();

  return prisma.$transaction(async (transaction) => {
    const profile = await transaction.professionalProfile.findUnique({
      where: { userId },
      include: { skills: true, experiences: true, education: true },
    });
    if (!profile) throw new MatchRunError(404, "Confirm a professional profile before running matches.");
    const confirmation = await transaction.resumeDocument.findFirst({
      where: { userId, profileConfirmedAt: { not: null } },
      select: { id: true },
    });
    if (!confirmation) throw new MatchRunError(422, "Confirm your profile from the review page before running matches.");

    const [startupRows, founderRows, relationshipRows] = await Promise.all([
      transaction.startup.findMany({ include: { facts: { include: { evidence: { include: { source: true } } } } } }),
      transaction.founder.findMany({ include: { facts: { include: { evidence: { include: { source: true } } } } } }),
      transaction.founderStartup.findMany({ include: { evidence: { include: { source: true } } } }),
    ]);

    const profileData = {
      id: profile.id,
      summary: profile.summary,
      interests: profile.interests,
      skills: profile.skills.map(({ id, name, level }) => ({ id, name, level })),
      experiences: profile.experiences.map(({ id, organization, role, description, startYear, endYear }) => ({ id, organization, role, description, startYear, endYear })),
      education: profile.education.map(({ id, institution, qualification, fieldOfStudy, startYear, endYear }) => ({ id, institution, qualification, fieldOfStudy, startYear, endYear })),
    };
    const { id: profileId, ...snapshotData } = profileData;
    const snapshot = profileMatchSnapshotSchema.parse({ version: 1, profileId, ...snapshotData });
    const directory: MatchDirectory = {
      startups: startupRows.map((startup) => ({
        id: startup.id,
        name: startup.name,
        archivedAt: startup.archivedAt,
        selectedNameFactId: startup.selectedNameFactId,
        facts: startup.facts.map(factFromDatabase),
      })),
      founders: founderRows.map((founder) => ({
        id: founder.id,
        name: founder.name,
        archivedAt: founder.archivedAt,
        selectedNameFactId: founder.selectedNameFactId,
        facts: founder.facts.map(factFromDatabase),
      })),
      relationships: relationshipRows.map((relationship) => ({
        id: relationship.id,
        founderId: relationship.founderId,
        startupId: relationship.startupId,
        role: relationship.role,
        status: relationship.status,
        evidence: evidenceFromRelation(relationship.evidence),
      })),
    };

    const scored = scoreFounderMatches(profileData, directory);
    const exclusions = matchExclusionsSchema.parse({
      version: 1,
      algorithmVersion: MATCHING_ALGORITHM_VERSION,
      exclusions: scored.exclusions,
    });

    const run = await transaction.matchRun.create({
      data: {
        userId,
        profileId: profile.id,
        algorithmVersion: MATCHING_ALGORITHM_VERSION,
        profileSnapshotJson: JSON.stringify(snapshot),
        exclusionsJson: JSON.stringify(exclusions),
      },
      select: { id: true, createdAt: true },
    });

    const results: Array<{ id: string; founderId: string; score: number; explanationJson: string }> = [];
    for (const match of scored.matches) {
      const result = await transaction.matchResult.create({
        data: {
          matchRunId: run.id,
          founderId: match.founderId,
          score: match.score,
          explanationJson: JSON.stringify(match.explanation),
        },
        select: { id: true, founderId: true, score: true, explanationJson: true },
      });
      results.push(result);
    }

    return {
      matchRunId: run.id,
      createdAt: run.createdAt.toISOString(),
      algorithmVersion: MATCHING_ALGORITHM_VERSION,
      results,
      exclusions,
    };
  }, { maxWait: 10_000, timeout: 30_000 });
}
