import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import {
  matchExplanationSchema,
  matchExclusionsSchema,
  profileMatchSnapshotSchema,
  type MatchExplanation,
  type MatchExclusions,
  type ProfileMatchSnapshot,
} from "@/modules/matching/matching-schema";

const idSchema = /^[A-Za-z0-9_-]{1,64}$/;

export type DiscoveryResult = {
  id: string;
  founderId: string;
  score: number;
  explanation: MatchExplanation | null;
};

export type DiscoveryRun = {
  id: string;
  algorithmVersion: string;
  createdAt: string;
  results: DiscoveryResult[];
  exclusions: MatchExclusions | null;
  profileSnapshot: ProfileMatchSnapshot | null;
  malformedExplanationCount: number;
  malformedSnapshot: boolean;
  malformedExclusions: boolean;
};

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function parseRun(run: {
  id: string;
  algorithmVersion: string;
  createdAt: Date;
  profileSnapshotJson: string;
  exclusionsJson: string | null;
  results: Array<{ id: string; founderId: string; score: number; explanationJson: string }>;
}): DiscoveryRun {
  const snapshotValue = parseJson(run.profileSnapshotJson);
  const snapshot = profileMatchSnapshotSchema.safeParse(snapshotValue);
  const exclusionValue = run.exclusionsJson === null ? null : parseJson(run.exclusionsJson);
  const exclusions = exclusionValue === null && run.exclusionsJson === null
    ? null
    : matchExclusionsSchema.safeParse(exclusionValue);
  const parsedExclusions = exclusions?.success ? exclusions.data : null;
  let malformedExplanationCount = 0;
  const results = run.results.map((result) => {
    const parsed = matchExplanationSchema.safeParse(parseJson(result.explanationJson));
    if (!parsed.success || parsed.data.score !== result.score || parsed.data.selectedOpportunity.founderId !== result.founderId) {
      malformedExplanationCount += 1;
      return { id: result.id, founderId: result.founderId, score: result.score, explanation: null };
    }
    return { id: result.id, founderId: result.founderId, score: result.score, explanation: parsed.data };
  });
  return {
    id: run.id,
    algorithmVersion: run.algorithmVersion,
    createdAt: run.createdAt.toISOString(),
    results,
    exclusions: parsedExclusions,
    profileSnapshot: snapshot.success ? snapshot.data : null,
    malformedExplanationCount,
    malformedSnapshot: !snapshot.success,
    malformedExclusions: run.exclusionsJson !== null && !parsedExclusions,
  };
}

const runSelect = {
  id: true,
  algorithmVersion: true,
  createdAt: true,
  profileSnapshotJson: true,
  exclusionsJson: true,
  results: {
    orderBy: [{ score: "desc" as const }, { founderId: "asc" as const }],
    select: { id: true, founderId: true, score: true, explanationJson: true },
  },
};

type RunRow = {
  id: string;
  algorithmVersion: string;
  createdAt: Date;
  profileSnapshotJson: string;
  exclusionsJson: string | null;
  results: Array<{ id: string; founderId: string; score: number; explanationJson: string }>;
};

/** Read only data belonging to the resolved local user; result JSON is validated before display. */
export async function loadDiscoveryData(requestedRunId?: string | null) {
  const userId = await resolveLocalUserId();
  const profile = await prisma.professionalProfile.findUnique({
    where: { userId },
    select: {
      id: true,
      skills: { select: { id: true } },
      experiences: { select: { id: true } },
      education: { select: { id: true } },
    },
  });
  const confirmedResume = profile
    ? await prisma.resumeDocument.findFirst({
      where: { userId, profileConfirmedAt: { not: null } },
      orderBy: { profileConfirmedAt: "desc" },
      select: { id: true, profileConfirmedAt: true },
    })
    : null;
  const latestResume = await prisma.resumeDocument.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const historyRows = await prisma.matchRun.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, algorithmVersion: true, createdAt: true },
  });
  const history = historyRows.map((run) => ({ id: run.id, algorithmVersion: run.algorithmVersion, createdAt: run.createdAt.toISOString() }));

  let requestedRunInvalid = false;
  let selectedRow: RunRow | null = null;
  if (requestedRunId !== undefined && requestedRunId !== null) {
    if (!idSchema.test(requestedRunId)) {
      requestedRunInvalid = true;
    } else {
      selectedRow = await prisma.matchRun.findFirst({ where: { id: requestedRunId, userId }, select: runSelect });
    }
  }
  if ((!requestedRunId || requestedRunInvalid) && historyRows[0]) {
    selectedRow = await prisma.matchRun.findFirst({ where: { id: historyRows[0].id, userId }, select: runSelect });
  }

  const [startupCount, founderCount] = await Promise.all([prisma.startup.count(), prisma.founder.count()]);
  return {
    profile: profile ? {
      id: profile.id,
      confirmed: confirmedResume !== null,
      confirmedResumeId: confirmedResume?.id ?? null,
      counts: { skills: profile.skills.length, experience: profile.experiences.length, education: profile.education.length },
    } : null,
    reviewResumeId: latestResume?.id ?? null,
    history,
    selectedRun: selectedRow ? parseRun(selectedRow) : null,
    requestedRunUnavailable: requestedRunId !== undefined && requestedRunId !== null && !requestedRunInvalid && !selectedRow,
    requestedRunInvalid,
    directoryEmpty: startupCount === 0 || founderCount === 0,
  };
}
