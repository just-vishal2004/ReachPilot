import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "@/modules/profile/local-user";
import { factProvenanceSchema } from "@/modules/directory/provenance";
import { matchExplanationSchema, profileMatchSnapshotSchema, type MatchExplanation, type ProfileMatchSnapshot } from "@/modules/matching/matching-schema";
import { extractMatchingTerms } from "@/modules/matching/normalization";
import {
  draftWorkspaceSchema,
  emailDraftViewSchema,
  emailPersonalizationSchema,
  type DraftWorkspace,
  type EmailDraftView,
  type EmailPersonalization,
} from "./email-draft-schema";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export class EmailDraftError extends Error {
  constructor(readonly status: 404 | 409 | 422, message: string) {
    super(message);
    this.name = "EmailDraftError";
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function orderedSnapshot(snapshot: ProfileMatchSnapshot): ProfileMatchSnapshot {
  return {
    ...snapshot,
    skills: [...snapshot.skills].sort((a, b) => a.id.localeCompare(b.id)),
    experiences: [...snapshot.experiences].sort((a, b) => a.id.localeCompare(b.id)),
    education: [...snapshot.education].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

function validEvidenceUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function snapshotFact(fact: {
  id: string; key: string; value: string; provenance: string; derivationRule: string | null;
  derivationNote: string | null; curatorReviewedAt: Date | null;
  evidence: { id: string; excerpt: string; locator: string | null; source: { id: string; title: string; url: string; accessedAt: Date } | null } | null;
}) {
  const evidence = fact.evidence;
  const source = evidence?.source;
  if (!evidence?.excerpt.trim() || !source || !source.title.trim() || !validEvidenceUrl(source.url)) return null;
  const provenance = factProvenanceSchema.safeParse({
    provenance: fact.provenance,
    derivationRule: fact.derivationRule ?? undefined,
    derivationNote: fact.derivationNote ?? undefined,
    curatorReviewedAt: fact.curatorReviewedAt?.toISOString() ?? null,
  });
  if (!provenance.success || (fact.provenance !== "SOURCE_STATED" && !fact.curatorReviewedAt)) return null;
  return {
    factId: fact.id,
    key: fact.key,
    value: fact.value,
    provenance: fact.provenance as "SOURCE_STATED" | "NORMALIZED" | "INFERRED",
    derivationRule: fact.derivationRule,
    derivationNote: fact.derivationNote,
    curatorReviewedAt: fact.curatorReviewedAt?.toISOString() ?? null,
    evidenceId: evidence.id,
    excerpt: evidence.excerpt,
    locator: evidence.locator,
    sourceId: source.id,
    sourceTitle: source.title,
    sourceUrl: source.url,
    sourceAccessedAt: source.accessedAt.toISOString(),
  };
}

function snapshotRelationshipEvidence(evidence: {
  id: string; excerpt: string; locator: string | null;
  source: { id: string; title: string; url: string; accessedAt: Date } | null;
}) {
  const source = evidence.source;
  if (!evidence.excerpt.trim() || !source || !source.title.trim() || !validEvidenceUrl(source.url)) return null;
  return {
    evidenceId: evidence.id,
    excerpt: evidence.excerpt,
    locator: evidence.locator,
    sourceId: source.id,
    sourceTitle: source.title,
    sourceUrl: source.url,
    sourceAccessedAt: source.accessedAt.toISOString(),
  };
}

function parseJson(value: string): unknown {
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

type GenerationContext = {
  userId: string;
  founderId: string;
  matchResultId: string;
  matchRunId: string;
  explanation: MatchExplanation;
  profile: {
    id: string; summary: string | null; interests: string | null;
    skills: Array<{ id: string; name: string; level: string | null }>;
    experiences: Array<{ id: string; organization: string; role: string; description: string | null; startYear: number | null; endYear: number | null }>;
    education: Array<{ id: string; institution: string; qualification: string | null; fieldOfStudy: string | null; startYear: number | null; endYear: number | null }>;
  };
  founderNameFact: NonNullable<ReturnType<typeof snapshotFact>>;
  startupNameFact: NonNullable<ReturnType<typeof snapshotFact>>;
  selectedDirectoryFacts: NonNullable<ReturnType<typeof snapshotFact>>[];
  relationshipEvidence: NonNullable<ReturnType<typeof snapshotRelationshipEvidence>>;
  founderName: string;
  startupName: string;
  founderRole: string;
  relationshipId: string;
};

async function readGenerationContext(transaction: Prisma.TransactionClient, userId: string, founderId: string, matchResultId: string): Promise<GenerationContext> {
  if (!ID.test(founderId) || !ID.test(matchResultId)) throw new EmailDraftError(404, "Matching result not found.");
  const result = await transaction.matchResult.findFirst({
    where: { id: matchResultId, founderId, matchRun: { userId } },
    include: { matchRun: true },
  });
  if (!result) throw new EmailDraftError(404, "Matching result not found in this local profile.");
  const userProfile = await transaction.professionalProfile.findFirst({
    where: { id: result.matchRun.profileId, userId },
    include: {
      skills: { orderBy: { id: "asc" } },
      experiences: { orderBy: { id: "asc" } },
      education: { orderBy: { id: "asc" } },
    },
  });
  if (!userProfile) throw new EmailDraftError(409, "The confirmed profile used for this match is no longer available.");
  const confirmedResume = await transaction.resumeDocument.findFirst({
    where: { userId, profileConfirmedAt: { not: null } }, select: { id: true },
  });
  if (!confirmedResume) throw new EmailDraftError(409, "Confirm a professional profile before drafting an email.");

  const explanationParse = matchExplanationSchema.safeParse(parseJson(result.explanationJson));
  const storedSnapshotParse = profileMatchSnapshotSchema.safeParse(parseJson(result.matchRun.profileSnapshotJson));
  if (!explanationParse.success || !storedSnapshotParse.success || explanationParse.data.score !== result.score ||
      explanationParse.data.selectedOpportunity.founderId !== founderId ||
      explanationParse.data.profileSnapshot.profileId !== userProfile.id) {
    throw new EmailDraftError(409, "This saved matching result is invalid and cannot support a draft.");
  }
  const explanation = explanationParse.data;
  const opportunity = explanation.selectedOpportunity;
  const currentSnapshot = profileMatchSnapshotSchema.parse({
    version: 1,
    profileId: userProfile.id,
    summary: userProfile.summary,
    interests: userProfile.interests,
    skills: userProfile.skills.map(({ id, name, level }) => ({ id, name, level })),
    experiences: userProfile.experiences.map(({ id, organization, role, description, startYear, endYear }) => ({ id, organization, role, description, startYear, endYear })),
    education: userProfile.education.map(({ id, institution, qualification, fieldOfStudy, startYear, endYear }) => ({ id, institution, qualification, fieldOfStudy, startYear, endYear })),
  });
  if (stableJson(orderedSnapshot(storedSnapshotParse.data)) !== stableJson(orderedSnapshot(currentSnapshot))) {
    throw new EmailDraftError(409, "Your confirmed profile has changed since this match. Run matching again before drafting.");
  }
  const expectedIds = {
    skills: userProfile.skills.map((item) => item.id).sort(),
    experiences: userProfile.experiences.map((item) => item.id).sort(),
    education: userProfile.education.map((item) => item.id).sort(),
  };
  if (stableJson(explanation.profileSnapshot.skillIds) !== stableJson(expectedIds.skills) ||
      stableJson(explanation.profileSnapshot.experienceIds) !== stableJson(expectedIds.experiences) ||
      stableJson(explanation.profileSnapshot.educationIds) !== stableJson(expectedIds.education) ||
      explanation.profileSnapshot.summary !== userProfile.summary || explanation.profileSnapshot.interests !== userProfile.interests) {
    throw new EmailDraftError(409, "This matching explanation no longer agrees with your confirmed profile.");
  }

  const [founder, startup, relationship] = await Promise.all([
    transaction.founder.findUnique({
      where: { id: founderId },
      include: { facts: { include: { evidence: { include: { source: true } } } } },
    }),
    transaction.startup.findUnique({
      where: { id: opportunity.startupId },
      include: { facts: { include: { evidence: { include: { source: true } } } } },
    }),
    transaction.founderStartup.findFirst({
      where: { id: opportunity.founderStartupId, founderId, startupId: opportunity.startupId, status: "CURRENT" },
      include: { evidence: { include: { source: true } } },
    }),
  ]);
  if (!founder || !startup || !relationship || founder.archivedAt || startup.archivedAt || relationship.role !== opportunity.founderRole) {
    throw new EmailDraftError(409, "The founder-startup opportunity is no longer current and eligible.");
  }
  const relationshipConflict = await transaction.founderStartup.findFirst({
    where: { founderId, startupId: opportunity.startupId, status: "CONFLICTED" }, select: { id: true },
  });
  if (relationshipConflict) throw new EmailDraftError(409, "The founder-startup relationship has an unresolved conflict.");
  const relationshipEvidence = snapshotRelationshipEvidence(relationship.evidence);
  if (!relationshipEvidence || stableJson(relationshipEvidence) !== stableJson(explanation.relationshipEvidence)) {
    throw new EmailDraftError(409, "Relationship evidence changed since this matching result. Run matching again.");
  }

  const founderNameFactRow = founder.facts.find((fact) => fact.id === founder.selectedNameFactId && fact.key === "name" && fact.status === "CURRENT" && fact.value === founder.name);
  const startupNameFactRow = startup.facts.find((fact) => fact.id === startup.selectedNameFactId && fact.key === "name" && fact.status === "CURRENT" && fact.value === startup.name);
  const founderNameFact = founderNameFactRow && snapshotFact(founderNameFactRow);
  const startupNameFact = startupNameFactRow && snapshotFact(startupNameFactRow);
  if (!founderNameFact || !startupNameFact || founder.name !== opportunity.founderName || startup.name !== opportunity.startupName) {
    throw new EmailDraftError(409, "A current, source-supported founder or startup name is unavailable.");
  }

  const supportedFacts: NonNullable<ReturnType<typeof snapshotFact>>[] = [];
  for (const factSnapshot of explanation.supportingFacts) {
    const isFounderFact = founder.facts.some((fact) => fact.id === factSnapshot.factId);
    const ownerFacts = isFounderFact ? founder.facts : startup.facts;
    const row = ownerFacts.find((fact) => fact.id === factSnapshot.factId && fact.key === factSnapshot.key && fact.status === "CURRENT");
    const currentFact = row && snapshotFact(row);
    if (!currentFact || stableJson(currentFact) !== stableJson(factSnapshot)) {
      throw new EmailDraftError(409, "A sourced fact in this matching result is stale or no longer eligible.");
    }
    const hasConflict = ownerFacts.some((fact) => fact.key === row.key && fact.status === "CONFLICTED");
    if (hasConflict) throw new EmailDraftError(409, "A sourced fact in this matching result has an unresolved conflict.");
    supportedFacts.push(currentFact);
  }
  const supportedIds = new Set(supportedFacts.map((fact) => fact.factId));
  const requiredFactIds = [founderNameFact.factId, startupNameFact.factId];
  if (requiredFactIds.some((id) => !supportedIds.has(id)) || explanation.components && Object.values(explanation.components).some((component) => component.factIds.some((id) => !supportedIds.has(id)))) {
    throw new EmailDraftError(409, "This matching result does not have complete evidence links for drafting.");
  }
  const country = supportedFacts.find((fact) => fact.key === "country");
  const headquarters = supportedFacts.find((fact) => fact.key === "headquarters");
  if (!country || country.value.trim().toLowerCase() !== "india" || !headquarters) {
    throw new EmailDraftError(409, "This startup no longer meets the supported India headquarters eligibility checks.");
  }

  const contextFactIds = new Set(Object.values(explanation.components).filter((component) => component.matchedTerms.length).flatMap((component) => component.factIds));
  const selectedDirectoryFacts = supportedFacts.filter((fact) =>
    fact.factId === founderNameFact.factId || fact.factId === startupNameFact.factId || contextFactIds.has(fact.factId),
  );
  return {
    userId, founderId, matchResultId, matchRunId: result.matchRunId, explanation, profile: userProfile,
    founderNameFact, startupNameFact, selectedDirectoryFacts, relationshipEvidence,
    founderName: founder.name, startupName: startup.name, founderRole: relationship.role, relationshipId: relationship.id,
  };
}

const SIGNAL_LABELS: Record<keyof MatchExplanation["components"], string> = {
  skills: "Confirmed skills", experience: "Work experience", interests: "Professional interests",
  summary: "Profile summary", founderRole: "Founder role context", education: "Education",
};

function generateContent(context: GenerationContext, revisionNumber: number) {
  const explanation = context.explanation;
  const profileFacts: EmailPersonalization["profileFacts"] = [];
  const signals: EmailPersonalization["matchingSignals"] = [];
  const addProfile = (recordId: string, recordType: "SKILL" | "EXPERIENCE" | "EDUCATION" | "SUMMARY" | "INTERESTS", label: string, value: string) => {
    if (!profileFacts.some((item) => item.recordId === recordId && item.recordType === recordType)) profileFacts.push({ recordId, recordType, label, value });
  };
  for (const [key, component] of Object.entries(explanation.components) as Array<[keyof MatchExplanation["components"], MatchExplanation["components"][keyof MatchExplanation["components"]]]>) {
    if (!component.matchedTerms.length) continue;
    signals.push({ key, label: SIGNAL_LABELS[key], matchedTerms: component.matchedTerms, profileRecordIds: component.profileRecordIds, factIds: component.factIds });
    if (key === "skills") {
      for (const id of component.profileRecordIds) {
        const item = context.profile.skills.find((record) => record.id === id);
        if (item) addProfile(item.id, "SKILL", "Confirmed skill", item.name);
      }
    } else if (key === "experience") {
      for (const id of component.profileRecordIds) {
        const item = context.profile.experiences.find((record) => record.id === id);
        if (item) addProfile(item.id, "EXPERIENCE", "Confirmed experience", `${item.role} at ${item.organization}`);
      }
    } else if (key === "education") {
      for (const id of component.profileRecordIds) {
        const item = context.profile.education.find((record) => record.id === id);
        if (item) addProfile(item.id, "EDUCATION", "Confirmed education", [item.qualification, item.fieldOfStudy, item.institution].filter(Boolean).join(" · "));
      }
    } else if (key === "summary" && context.profile.summary) {
      addProfile(context.profile.id, "SUMMARY", "Confirmed professional summary", context.profile.summary);
    } else if (key === "interests" && context.profile.interests) {
      addProfile(context.profile.id, "INTERESTS", "Confirmed professional interests", context.profile.interests);
    }
  }
  const founderRoleSignal = explanation.components.founderRole;
  const roleTerms = new Set(founderRoleSignal.matchedTerms);
  if (context.profile.summary && extractMatchingTerms([context.profile.summary]).some((term) => roleTerms.has(term))) {
    addProfile(context.profile.id, "SUMMARY", "Confirmed professional summary", context.profile.summary);
  }
  if (context.profile.interests && extractMatchingTerms([context.profile.interests]).some((term) => roleTerms.has(term))) {
    addProfile(context.profile.id, "INTERESTS", "Confirmed professional interests", context.profile.interests);
  }
  const skillNames = profileFacts.filter((fact) => fact.recordType === "SKILL").map((fact) => fact.value).slice(0, 3);
  const experiences = profileFacts.filter((fact) => fact.recordType === "EXPERIENCE").map((fact) => fact.value).slice(0, 2);
  const education = profileFacts.filter((fact) => fact.recordType === "EDUCATION").map((fact) => fact.value).slice(0, 1);
  const backgroundParts = [
    skillNames.length ? `skills in ${skillNames.join(" and ")}` : "",
    experiences.length ? `experience as ${experiences.join(" and ")}` : "",
    education.length && !skillNames.length && !experiences.length ? `education in ${education.join(" and ")}` : "",
  ].filter(Boolean);
  const matchedTerms = [...new Set(signals.flatMap((signal) => signal.matchedTerms))].slice(0, 5);
  const relationshipAndConnection = `Your role as ${context.founderRole} at ${context.startupName} caught my attention. The saved matching analysis surfaced shared terms (${matchedTerms.join(", ")}) across my confirmed profile and this opportunity.`;
  const background = backgroundParts.length
    ? `My confirmed background includes ${backgroundParts.join(" and ")}.`
    : "The matching analysis surfaced a possible connection with my confirmed professional profile.";
  const subject = `A question about ${context.startupName}`;
  const body = `Hello ${context.founderName},\n\n${relationshipAndConnection}\n\n${background}\n\nI’d value your perspective on whether this background could be relevant to your work. Would you be open to a brief conversation?\n\nBest,\n[Your name]`;
  const availableMatchedKeys = new Set(signals.map((signal) => signal.key));
  const unavailableSignals = [
    "No independently verified founder email address is attached to this draft; no contact details were used.",
    "The founder-startup role has linked evidence, but the relationship model does not record separate curator review.",
    ...explanation.missingProfileSignals,
    ...(["skills", "experience", "education", "interests", "summary"] as const)
      .filter((key) => !availableMatchedKeys.has(key))
      .map((key) => `${SIGNAL_LABELS[key]} had no matching signal in this run.`),
    ...explanation.ignoredFacts.map((fact) => `Directory ${fact.key} was not used: ${fact.reason}`),
  ];
  const usedSignalFactIds = new Set(signals.flatMap((signal) => signal.factIds));
  const directoryFacts = [context.founderNameFact, context.startupNameFact, ...context.selectedDirectoryFacts]
    .filter((fact, index, all) => all.findIndex((other) => other.factId === fact.factId) === index)
    .filter((fact) => fact.factId === context.founderNameFact.factId || fact.factId === context.startupNameFact.factId || usedSignalFactIds.has(fact.factId));
  const personalization = emailPersonalizationSchema.parse({
    version: 1,
    matchResultId: context.matchResultId,
    matchRunId: context.matchRunId,
    revisionNumber,
    generatedAt: new Date().toISOString(),
    opportunity: {
      founderId: context.founderId, founderName: context.founderName,
      startupId: context.explanation.selectedOpportunity.startupId, startupName: context.startupName,
      relationshipId: context.relationshipId, founderRole: context.founderRole,
      relationshipEvidence: context.relationshipEvidence,
    },
    profileFacts,
    directoryFacts,
    matchingSignals: signals,
    unavailableSignals: [...new Set(unavailableSignals)],
    generatedContent: { subject, body },
  });
  return { subject, body, personalization };
}

type DraftRow = {
  id: string; founderId: string; matchResultId: string | null; subject: string; body: string;
  status: string; factsUsedJson: string; createdAt: Date; updatedAt: Date;
};

function presentDraft(row: DraftRow): EmailDraftView | null {
  const personalization = emailPersonalizationSchema.safeParse(parseJson(row.factsUsedJson));
  const result = emailDraftViewSchema.safeParse({
    id: row.id, founderId: row.founderId, matchResultId: row.matchResultId,
    subject: row.subject, body: row.body, status: row.status,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    personalization: personalization.success ? personalization.data : null,
  });
  return result.success ? result.data : null;
}

async function createDraftInTransaction(transaction: Prisma.TransactionClient, userId: string, founderId: string, matchResultId: string) {
  const context = await readGenerationContext(transaction, userId, founderId, matchResultId);
  const previousCount = await transaction.emailDraft.count({ where: { userId, founderId, matchResultId } });
  const generated = generateContent(context, previousCount + 1);
  const row = await transaction.emailDraft.create({
    data: {
      userId, founderId, matchResultId,
      subject: generated.subject,
      body: generated.body,
      status: "DRAFT",
      generationProvider: "TEMPLATE",
      modelName: null,
      factsUsedJson: JSON.stringify(generated.personalization),
    },
  });
  return presentDraft(row)!;
}

export async function createEmailDraft(founderId: string, matchResultId: string) {
  const userId = await resolveLocalUserId();
  return prisma.$transaction((transaction) => createDraftInTransaction(transaction, userId, founderId, matchResultId));
}

export async function regenerateEmailDraft(draftId: string) {
  if (!ID.test(draftId)) throw new EmailDraftError(404, "Draft not found.");
  const userId = await resolveLocalUserId();
  return prisma.$transaction(async (transaction) => {
    const previous = await transaction.emailDraft.findFirst({
      where: { id: draftId, userId }, select: { id: true, founderId: true, matchResultId: true, status: true },
    });
    if (!previous) throw new EmailDraftError(404, "Draft not found.");
    if (previous.status !== "DRAFT" || !previous.matchResultId) throw new EmailDraftError(409, "This draft no longer has an eligible matching result to regenerate from.");
    return createDraftInTransaction(transaction, userId, previous.founderId, previous.matchResultId);
  });
}

export async function saveEmailDraft(draftId: string, input: { subject: string; body: string }) {
  if (!ID.test(draftId)) throw new EmailDraftError(404, "Draft not found.");
  const userId = await resolveLocalUserId();
  return prisma.$transaction(async (transaction) => {
    const existing = await transaction.emailDraft.findFirst({ where: { id: draftId, userId } });
    if (!existing) throw new EmailDraftError(404, "Draft not found.");
    if (existing.status !== "DRAFT") throw new EmailDraftError(409, "Only an unsent draft can be edited.");
    const updated = await transaction.emailDraft.update({
      where: { id: existing.id },
      data: { subject: input.subject, body: input.body },
    });
    const presented = presentDraft(updated);
    if (!presented) throw new EmailDraftError(409, "The saved draft explanation could not be validated.");
    return presented;
  });
}

export async function loadDraftWorkspace(founderId: string, matchResultId: string): Promise<DraftWorkspace> {
  if (!ID.test(founderId) || !ID.test(matchResultId)) throw new EmailDraftError(404, "Matching result not found.");
  const userId = await resolveLocalUserId();
  return prisma.$transaction(async (transaction) => {
    const result = await transaction.matchResult.findFirst({
      where: { id: matchResultId, founderId, matchRun: { userId } },
      include: { matchRun: true },
    });
    if (!result) throw new EmailDraftError(404, "Matching result not found in this local profile.");
    const parsed = matchExplanationSchema.safeParse(parseJson(result.explanationJson));
    if (!parsed.success || parsed.data.score !== result.score || parsed.data.selectedOpportunity.founderId !== founderId) {
      throw new EmailDraftError(409, "This saved matching explanation is invalid.");
    }
    const opportunity = parsed.data.selectedOpportunity;
    const rows = await transaction.emailDraft.findMany({
      where: { userId, founderId, matchResultId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const drafts = rows.map((row) => presentDraft(row)).filter((row): row is EmailDraftView => row !== null);
    let eligible = true;
    let unavailableReason: string | null = null;
    try { await readGenerationContext(transaction, userId, founderId, matchResultId); }
    catch (error) {
      if (error instanceof EmailDraftError && error.status === 409) {
        eligible = false;
        unavailableReason = error.message;
      } else throw error;
    }
    return draftWorkspaceSchema.parse({
      founderId, founderName: opportunity.founderName,
      startupId: opportunity.startupId, startupName: opportunity.startupName,
      matchResultId, matchRunId: result.matchRunId, matchingScore: result.score, eligible, unavailableReason, drafts,
      currentEvidence: parsed.data.supportingFacts,
      malformedDraftCount: rows.length - drafts.length,
    });
  });
}
