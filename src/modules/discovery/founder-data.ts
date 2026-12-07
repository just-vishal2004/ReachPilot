import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import { factProvenanceSchema } from "@/modules/directory/provenance";
import { matchExplanationSchema } from "@/modules/matching/matching-schema";

const idSchema = /^[A-Za-z0-9_-]{1,64}$/;

type SourceWithEvidence = {
  id: string;
  excerpt: string;
  locator: string | null;
  source: { id: string; title: string; url: string; accessedAt: Date } | null;
};

function evidenceIsUsable(evidence: SourceWithEvidence | null) {
  if (!evidence?.excerpt.trim() || !evidence.source?.id || !evidence.source.title.trim()) return false;
  try {
    const url = new URL(evidence.source.url);
    return (url.protocol === "https:" || url.protocol === "http:") && Number.isFinite(evidence.source.accessedAt.getTime());
  } catch {
    return false;
  }
}

function presentFact(fact: {
  id: string;
  key: string;
  value: string;
  status: string;
  provenance: string;
  derivationRule: string | null;
  derivationNote: string | null;
  curatorReviewedAt: Date | null;
  evidence: SourceWithEvidence | null;
}) {
  const provenance = factProvenanceSchema.safeParse({
    provenance: fact.provenance,
    derivationRule: fact.derivationRule ?? undefined,
    derivationNote: fact.derivationNote ?? undefined,
    curatorReviewedAt: fact.curatorReviewedAt?.toISOString() ?? null,
  });
  const provenanceLabel = fact.provenance === "UNKNOWN"
    ? "Legacy provenance unknown"
    : fact.provenance === "SOURCE_STATED"
      ? "Source-stated"
      : fact.provenance === "NORMALIZED"
        ? "Normalized"
        : fact.provenance === "INFERRED"
          ? "Inferred"
          : "Unsupported provenance";
  const reviewRequired = fact.provenance === "UNKNOWN" || !provenance.success ||
    (fact.provenance !== "SOURCE_STATED" && !fact.curatorReviewedAt);
  return {
    id: fact.id,
    key: fact.key,
    value: fact.value,
    provenance: provenanceLabel,
    derivationRule: fact.derivationRule,
    derivationNote: fact.derivationNote,
    curatorReviewedAt: fact.curatorReviewedAt?.toISOString() ?? null,
    status: fact.status,
    evidence: evidenceIsUsable(fact.evidence) ? {
      id: fact.evidence!.id,
      excerpt: fact.evidence!.excerpt,
      locator: fact.evidence!.locator,
      sourceId: fact.evidence!.source!.id,
      sourceTitle: fact.evidence!.source!.title,
      sourceUrl: fact.evidence!.source!.url,
      sourceAccessedAt: fact.evidence!.source!.accessedAt.toISOString(),
    } : null,
    reviewRequired,
  };
}

/** Load public directory facts and enforce ownership only for the user's run context. */
export async function loadFounderDetail(founderId: string, options: { startupId?: string | null; runId?: string | null } = {}) {
  if (!idSchema.test(founderId)) return null;
  if (options.startupId && !idSchema.test(options.startupId)) return null;
  const userId = await resolveLocalUserId();
  let requestedStartupId = options.startupId ?? null;
  let selectedMatchRunId: string | null = null;
  let selectedMatchResultId: string | null = null;

  if (options.runId !== undefined && options.runId !== null) {
    if (!idSchema.test(options.runId)) return null;
    const ownedRun = await prisma.matchRun.findFirst({
      where: { id: options.runId, userId },
      select: { id: true, results: { where: { founderId }, select: { id: true, founderId: true, explanationJson: true }, take: 1 } },
    });
    const result = ownedRun?.results[0];
    if (!ownedRun || !result) return null;
    let parsed: unknown;
    try { parsed = JSON.parse(result.explanationJson) as unknown; } catch { return null; }
    const explanation = matchExplanationSchema.safeParse(parsed);
    if (!explanation.success || explanation.data.selectedOpportunity.founderId !== founderId) return null;
    if (requestedStartupId && requestedStartupId !== explanation.data.selectedOpportunity.startupId) return null;
    requestedStartupId = explanation.data.selectedOpportunity.startupId;
    selectedMatchRunId = ownedRun.id;
    selectedMatchResultId = result.id;
  }

  const founder = await prisma.founder.findUnique({
    where: { id: founderId },
    include: {
      facts: { include: { evidence: { include: { source: true } } }, orderBy: { createdAt: "desc" } },
      startups: {
        where: { status: { in: ["CURRENT", "CONFLICTED"] } },
        include: {
          evidence: { include: { source: true } },
          startup: { include: { facts: { include: { evidence: { include: { source: true } } }, orderBy: { createdAt: "desc" } } } },
        },
      },
    },
  });
  if (!founder) return null;

  const founderFacts = founder.facts.map(presentFact);
  const founderConflictKeys = new Set(founderFacts.filter((fact) => fact.status === "CONFLICTED").map((fact) => fact.key));
  const selectedNameFact = founderFacts.find((fact) => fact.id === founder.selectedNameFactId && fact.key === "name" && fact.status === "CURRENT" && fact.value === founder.name && fact.evidence && !fact.reviewRequired && !founderConflictKeys.has("name"));
  const supportedFounderFacts = founderFacts.filter((fact) => fact.status === "CURRENT" && fact.evidence && !fact.reviewRequired && !founderConflictKeys.has(fact.key));
  const reviewFounderFacts = founderFacts.filter((fact) => fact.status === "CURRENT" && fact.evidence && fact.reviewRequired && !founderConflictKeys.has(fact.key));
  const conflictedFounderFacts = founderFacts.filter((fact) => (fact.status === "CONFLICTED" || founderConflictKeys.has(fact.key)) && fact.evidence);

  const conflictedStartupIds = new Set(founder.startups.filter((relationship) => relationship.status === "CONFLICTED").map((relationship) => relationship.startupId));
  const relationshipViews = founder.startups
    .filter((relationship) => relationship.role.trim() && evidenceIsUsable(relationship.evidence))
    .map((relationship) => {
      const startupFacts = relationship.startup.facts.map(presentFact);
      const startupConflictKeys = new Set(startupFacts.filter((fact) => fact.status === "CONFLICTED").map((fact) => fact.key));
      const startupName = startupFacts.find((fact) => fact.id === relationship.startup.selectedNameFactId && fact.key === "name" && fact.status === "CURRENT" && fact.value === relationship.startup.name && fact.evidence && !fact.reviewRequired && !startupConflictKeys.has("name"));
      const supportedStartupFacts = startupFacts.filter((fact) => fact.status === "CURRENT" && fact.evidence && !fact.reviewRequired && !startupConflictKeys.has(fact.key));
      const reviewStartupFacts = startupFacts.filter((fact) => fact.status === "CURRENT" && fact.evidence && fact.reviewRequired && !startupConflictKeys.has(fact.key));
      const conflictedStartupFacts = startupFacts.filter((fact) => (fact.status === "CONFLICTED" || startupConflictKeys.has(fact.key)) && fact.evidence);
      const relationSource = relationship.evidence.source!;
      return {
        id: relationship.id,
        startupId: relationship.startupId,
        status: relationship.status,
        startupArchived: relationship.startup.archivedAt !== null,
        startupName: startupName ? startupName.value : null,
        role: relationship.role,
        relationshipEvidence: {
          evidenceId: relationship.evidence.id,
          excerpt: relationship.evidence.excerpt,
          locator: relationship.evidence.locator,
          sourceId: relationSource.id,
          sourceTitle: relationSource.title,
          sourceUrl: relationSource.url,
          sourceAccessedAt: relationSource.accessedAt.toISOString(),
        },
        facts: supportedStartupFacts,
        reviewFacts: reviewStartupFacts,
        conflictedFacts: conflictedStartupFacts,
        missingFactKeys: ["website", "description", "sector", "country", "headquarters", "foundedYear", "stage"].filter((key) =>
          !supportedStartupFacts.some((fact) => fact.key === key) && !conflictedStartupFacts.some((fact) => fact.key === key),
        ),
      };
    });
  const relationships = relationshipViews
    .filter((relationship) => relationship.status === "CURRENT" && !relationship.startupArchived && !conflictedStartupIds.has(relationship.startupId))
    .filter((relationship) => !requestedStartupId || relationship.startupId === requestedStartupId)
    .sort((left, right) => (left.startupName ?? "").localeCompare(right.startupName ?? "", "en") || left.startupId.localeCompare(right.startupId));
  const conflictedRelationships = relationshipViews
    .filter((relationship) => relationship.status === "CONFLICTED" || conflictedStartupIds.has(relationship.startupId))
    .filter((relationship) => !requestedStartupId || relationship.startupId === requestedStartupId);

  if (requestedStartupId && !relationshipViews.some((relationship) => relationship.startupId === requestedStartupId)) return null;

  return {
    founderId: founder.id,
    archived: founder.archivedAt !== null,
    founderName: selectedNameFact?.value ?? null,
    nameNeedsReview: selectedNameFact === undefined,
    founderFacts: supportedFounderFacts,
    founderReviewFacts: reviewFounderFacts,
    conflictedFounderFacts,
    relationships,
    conflictedRelationships,
    selectedRelationship: requestedStartupId
      ? relationships.find((relationship) => relationship.startupId === requestedStartupId) ?? null
      : relationships[0] ?? null,
    missingFounderName: selectedNameFact === undefined,
    selectedMatchRunId,
    selectedMatchResultId,
  };
}
