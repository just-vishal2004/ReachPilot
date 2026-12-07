import { factProvenanceSchema } from "@/modules/directory/provenance";
import { extractMatchingTerms, normalizeText } from "./normalization";
import {
  COMPONENT_WEIGHTS,
  MATCHING_ALGORITHM_VERSION,
  MATCH_EXPLANATION_VERSION,
  matchExplanationSchema,
  type MatchComponentKey,
  type MatchExclusion,
  type MatchExplanation,
} from "./matching-schema";

export type MatchEvidence = {
  id: string;
  excerpt: string;
  locator: string | null;
  source: { id: string; title: string; url: string; accessedAt: Date } | null;
} | null;

export type MatchFact = {
  id: string;
  key: string;
  value: string;
  status: string;
  provenance: string;
  derivationRule: string | null;
  derivationNote: string | null;
  curatorReviewedAt: Date | null;
  evidence: MatchEvidence;
};

export type ConfirmedMatchProfile = {
  id: string;
  summary: string | null;
  interests: string | null;
  skills: Array<{ id: string; name: string; level: string | null }>;
  experiences: Array<{
    id: string;
    organization: string;
    role: string;
    description: string | null;
    startYear: number | null;
    endYear: number | null;
  }>;
  education: Array<{
    id: string;
    institution: string;
    qualification: string | null;
    fieldOfStudy: string | null;
    startYear: number | null;
    endYear: number | null;
  }>;
};

export type MatchDirectory = {
  startups: Array<{
    id: string;
    name: string;
    archivedAt: Date | null;
    selectedNameFactId: string | null;
    facts: MatchFact[];
  }>;
  founders: Array<{
    id: string;
    name: string;
    archivedAt: Date | null;
    selectedNameFactId: string | null;
    facts: MatchFact[];
  }>;
  relationships: Array<{
    id: string;
    founderId: string;
    startupId: string;
    role: string;
    status: string;
    evidence: MatchEvidence;
  }>;
};

export type ScoredFounderMatch = { founderId: string; score: number; explanation: MatchExplanation };
export type MatchScoreResult = { matches: ScoredFounderMatch[]; exclusions: MatchExclusion[] };

type EntityWithFacts = { id: string; name: string; archivedAt: Date | null; selectedNameFactId: string | null; facts: MatchFact[] };

function evidenceIsValid(evidence: Exclude<MatchEvidence, null>) {
  if (!evidence.excerpt.trim() || !evidence.source?.id || !evidence.source.title.trim()) return false;
  try {
    const url = new URL(evidence.source.url);
    return (url.protocol === "https:" || url.protocol === "http:") && Number.isFinite(evidence.source.accessedAt.getTime());
  } catch {
    return false;
  }
}

function factSupported(fact: MatchFact): { accepted: boolean; reason?: string } {
  if (fact.status !== "CURRENT") return { accepted: false, reason: fact.status === "STALE" ? "Fact is stale." : fact.status === "CONFLICTED" ? "Fact is conflicted." : "Fact status is unsupported." };
  if (!fact.evidence || !evidenceIsValid(fact.evidence)) return { accepted: false, reason: "Fact has no usable evidence linked to a valid source." };
  const provenance = factProvenanceSchema.safeParse({
    provenance: fact.provenance,
    derivationRule: fact.derivationRule ?? undefined,
    derivationNote: fact.derivationNote ?? undefined,
    curatorReviewedAt: fact.curatorReviewedAt?.toISOString() ?? null,
  });
  if (!provenance.success) return { accepted: false, reason: "Fact provenance metadata is invalid or unknown." };
  if (fact.provenance !== "SOURCE_STATED" && !fact.curatorReviewedAt) {
    return { accepted: false, reason: "Normalized or inferred fact has not been curator-reviewed." };
  }
  if (!fact.value.trim()) return { accepted: false, reason: "Fact value is blank." };
  return { accepted: true };
}

function exclusion(
  reason: MatchExclusion["reason"],
  detail: string,
  values: Partial<Pick<MatchExclusion, "founderId" | "startupId" | "founderStartupId" | "relatedFactIds" | "relatedEvidenceIds">> = {},
): MatchExclusion {
  return { founderId: null, startupId: null, founderStartupId: null, relatedFactIds: [], relatedEvidenceIds: [], ...values, reason, detail };
}

function snapshots(entity: EntityWithFacts, key: string): MatchFact[] {
  return entity.facts.filter((fact) => fact.key === key);
}

function evidenceIds(facts: MatchFact[]): string[] {
  return facts.flatMap((fact) => fact.evidence ? [fact.evidence.id] : []);
}

function checkEntityName(entity: EntityWithFacts, kind: "startup" | "founder") {
  const nameFacts = snapshots(entity, "name");
  const conflicts = nameFacts.filter((fact) => fact.status === "CONFLICTED");
  const currentFacts = nameFacts.filter((fact) => fact.status === "CURRENT");
  const fact = nameFacts.find((candidate) => candidate.id === entity.selectedNameFactId && candidate.value === entity.name);
  const supported = fact && currentFacts.length === 1
    ? factSupported(fact)
    : { accepted: false, reason: "Selected name fact is missing, ambiguous, or does not match the displayed name." };
  const hasConflict = conflicts.length > 0;
  if (!supported.accepted || hasConflict) {
    return {
      fact: null,
      conflict: hasConflict,
      reason: hasConflict ? `A ${kind} name claim has an unresolved conflict.` : supported.reason ?? "Name fact is unsupported.",
      allFacts: nameFacts,
    };
  }
  return { fact: fact ?? null, conflict: false, reason: "", allFacts: nameFacts };
}

function usableCurrentFacts(
  entity: EntityWithFacts,
  keys: string[],
  ignored: MatchExplanation["ignoredFacts"],
) {
  const accepted: MatchFact[] = [];
  for (const fact of entity.facts.filter((item) => keys.includes(item.key))) {
    const openConflict = entity.facts.some((item) => item.key === fact.key && item.status === "CONFLICTED");
    if (openConflict) {
      ignored.push({ factId: fact.id, key: fact.key, reason: "This fact key has an unresolved conflicting claim." });
      continue;
    }
    const result = factSupported(fact);
    if (result.accepted) accepted.push(fact);
    else ignored.push({ factId: fact.id, key: fact.key, reason: result.reason ?? "Fact is not eligible." });
  }
  return accepted;
}

function factSnapshot(fact: MatchFact) {
  const evidence = fact.evidence!;
  const source = evidence.source!;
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

function relationshipEvidenceSnapshot(evidence: Exclude<MatchEvidence, null>) {
  const source = evidence.source!;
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

function component(
  key: MatchComponentKey,
  profileValues: string[],
  profileRecords: Array<{ id: string; values: string[] }>,
  directoryValues: string[],
  factIds: string[],
) {
  const profileTerms = extractMatchingTerms(profileValues);
  const directoryTerms = extractMatchingTerms(directoryValues);
  const directorySet = new Set(directoryTerms);
  const matchedTerms = profileTerms.filter((term) => directorySet.has(term));
  const matchedSet = new Set(matchedTerms);
  const profileRecordIds = profileRecords
    .filter((record) => extractMatchingTerms(record.values).some((term) => matchedSet.has(term)))
    .map((record) => record.id)
    .sort();
  const active = profileTerms.length > 0 && directoryTerms.length > 0;
  return {
    weight: COMPONENT_WEIGHTS[key],
    active,
    matchedFraction: active ? matchedTerms.length / profileTerms.length : null,
    profileTerms,
    directoryTerms,
    matchedTerms,
    profileRecordIds,
    factIds: active ? [...new Set(factIds)].sort() : [],
  };
}

function compareMatches(left: ScoredFounderMatch, right: ScoredFounderMatch): number {
  return right.score - left.score ||
    right.explanation.evidenceCoverage - left.explanation.evidenceCoverage ||
    normalizeText(left.explanation.selectedOpportunity.startupName).localeCompare(normalizeText(right.explanation.selectedOpportunity.startupName), "en") ||
    normalizeText(left.explanation.selectedOpportunity.founderName).localeCompare(normalizeText(right.explanation.selectedOpportunity.founderName), "en") ||
    left.founderId.localeCompare(right.founderId);
}

/**
 * Scores founder-startup assertions independently, then keeps the best startup
 * opportunity per founder because MatchResult is unique by (run, founder).
 * FounderStartup currently has no curator-review field: its evidence linkage is
 * required, but must not be represented as proof that a human reviewed it.
 */
export function scoreFounderMatches(profile: ConfirmedMatchProfile, directory: MatchDirectory): MatchScoreResult {
  const matches: ScoredFounderMatch[] = [];
  const exclusions: MatchExclusion[] = [];
  const startups = new Map(directory.startups.map((startup) => [startup.id, startup]));
  const founders = new Map(directory.founders.map((founder) => [founder.id, founder]));
  const relationshipsByFounder = new Map<string, MatchDirectory["relationships"]>();
  for (const relationship of directory.relationships) {
    const current = relationshipsByFounder.get(relationship.founderId) ?? [];
    current.push(relationship);
    relationshipsByFounder.set(relationship.founderId, current);
  }

  const startupEligibility = new Map<string, { accepted: boolean; facts: MatchFact[]; ignored: MatchExplanation["ignoredFacts"]; reason?: MatchExclusion["reason"]; detail?: string }>();
  for (const startup of directory.startups) {
    const name = checkEntityName(startup, "startup");
    if (startup.archivedAt) {
      startupEligibility.set(startup.id, { accepted: false, facts: [], ignored: [], reason: "ARCHIVED_STARTUP", detail: "Startup is archived." });
      continue;
    }
    if (!name.fact) {
      startupEligibility.set(startup.id, { accepted: false, facts: name.allFacts, ignored: [], reason: "MISSING_OR_UNSUPPORTED_STARTUP_NAME", detail: name.reason });
      continue;
    }
    const required = ["country", "headquarters"] as const;
    const requiredFacts: MatchFact[] = [name.fact];
    let failure: { reason: MatchExclusion["reason"]; detail: string; facts: MatchFact[] } | undefined;
    for (const key of required) {
      const keyFacts = snapshots(startup, key);
      const conflicts = keyFacts.filter((fact) => fact.status === "CONFLICTED");
      if (conflicts.length) {
        failure = { reason: "UNRESOLVED_REQUIRED_STARTUP_FACT_CONFLICT", detail: `Required startup ${key} claim has an unresolved conflict.`, facts: conflicts };
        break;
      }
      const current = keyFacts.filter((fact) => fact.status === "CURRENT");
      const supported = current.filter((fact) => factSupported(fact).accepted);
      if (supported.length !== 1) {
        failure = {
          reason: key === "country" ? "MISSING_OR_UNSUPPORTED_COUNTRY" : "MISSING_OR_UNSUPPORTED_HEADQUARTERS",
          detail: `Startup needs one current evidence-linked, supported ${key} fact.`, facts: keyFacts,
        };
        break;
      }
      if (key === "country" && normalizeText(supported[0].value) !== "india") {
        failure = { reason: "COUNTRY_NOT_INDIA", detail: "The supported current country value is not India.", facts: [supported[0]] };
        break;
      }
      requiredFacts.push(supported[0]);
    }
    if (failure) {
      startupEligibility.set(startup.id, { accepted: false, facts: failure.facts, ignored: [], reason: failure.reason, detail: failure.detail });
      continue;
    }
    startupEligibility.set(startup.id, { accepted: true, facts: requiredFacts, ignored: [] });
  }

  const founderEligibility = new Map<string, { accepted: boolean; nameFact: MatchFact | null; reason?: MatchExclusion["reason"]; detail?: string; facts: MatchFact[] }>();
  for (const founder of directory.founders) {
    if (founder.archivedAt) {
      founderEligibility.set(founder.id, { accepted: false, nameFact: null, reason: "ARCHIVED_FOUNDER", detail: "Founder is archived.", facts: [] });
      continue;
    }
    const name = checkEntityName(founder, "founder");
    founderEligibility.set(founder.id, name.fact
      ? { accepted: true, nameFact: name.fact, facts: [name.fact] }
      : {
        accepted: false,
        nameFact: null,
        reason: name.conflict ? "UNRESOLVED_FOUNDER_NAME_CONFLICT" : "MISSING_OR_UNSUPPORTED_FOUNDER_NAME",
        detail: name.reason,
        facts: name.allFacts,
      });
  }

  for (const startup of directory.startups) {
    const eligibility = startupEligibility.get(startup.id)!;
    if (!eligibility.accepted) {
      exclusions.push(exclusion(eligibility.reason ?? "MISSING_OR_UNSUPPORTED_STARTUP_NAME", eligibility.detail ?? "Startup is not eligible.", {
        startupId: startup.id,
        relatedFactIds: eligibility.facts.map((fact) => fact.id),
        relatedEvidenceIds: evidenceIds(eligibility.facts),
      }));
    }
  }
  for (const founder of directory.founders) {
    const eligibility = founderEligibility.get(founder.id)!;
    if (!eligibility.accepted) {
      exclusions.push(exclusion(eligibility.reason ?? "MISSING_OR_UNSUPPORTED_FOUNDER_NAME", eligibility.detail ?? "Founder is not eligible.", {
        founderId: founder.id,
        relatedFactIds: eligibility.facts.map((fact) => fact.id),
        relatedEvidenceIds: evidenceIds(eligibility.facts),
      }));
    }
  }

  for (const relationship of directory.relationships) {
    const startup = startups.get(relationship.startupId);
    const founder = founders.get(relationship.founderId);
    const common = { founderId: relationship.founderId, startupId: relationship.startupId, founderStartupId: relationship.id };
    if (!startup || !founder) {
      exclusions.push(exclusion("STALE_OR_CONFLICTED_RELATIONSHIP", "Relationship references a missing directory entity.", common));
      continue;
    }
    const startupCheck = startupEligibility.get(startup.id)!;
    if (!startupCheck.accepted) continue;
    const founderCheck = founderEligibility.get(founder.id)!;
    if (!founderCheck.accepted || !founderCheck.nameFact) continue;
    if (relationship.status !== "CURRENT") {
      exclusions.push(exclusion("STALE_OR_CONFLICTED_RELATIONSHIP", `Relationship status is ${relationship.status}.`, common,));
      continue;
    }
    const relationConflicts = directory.relationships.filter((item) => item.founderId === founder.id && item.startupId === startup.id && item.status === "CONFLICTED");
    if (relationConflicts.length) {
      exclusions.push(exclusion("UNRESOLVED_RELATIONSHIP_CONFLICT", "A relationship assertion for this founder/startup pair has an unresolved conflict.", {
        ...common,
        relatedEvidenceIds: [...evidenceIds([founderCheck.nameFact, ...startupCheck.facts]), ...relationConflicts.flatMap((item) => item.evidence ? [item.evidence.id] : [])],
        relatedFactIds: [...founderCheck.nameFact ? [founderCheck.nameFact.id] : [], ...startupCheck.facts.map((fact) => fact.id)],
      }));
      continue;
    }
    if (!relationship.role.trim()) {
      exclusions.push(exclusion("MISSING_RELATIONSHIP_ROLE", "Relationship has no usable founder role.", common));
      continue;
    }
    if (!relationship.evidence || !evidenceIsValid(relationship.evidence)) {
      exclusions.push(exclusion("MISSING_OR_UNSUPPORTED_RELATIONSHIP_EVIDENCE", "Relationship evidence does not link to a source.", {
        ...common,
        relatedEvidenceIds: relationship.evidence ? [relationship.evidence.id] : [],
      }));
      continue;
    }

    const ignoredFacts: MatchExplanation["ignoredFacts"] = [];
    const contextFacts = usableCurrentFacts(startup, ["sector", "description"], ignoredFacts);
    const startupContext = contextFacts.map((fact) => fact.value);
    const allProfileTerms = [
      ...profile.skills.map((skill) => skill.name),
      ...profile.experiences.flatMap((item) => [item.organization, item.role, item.description ?? ""]),
      ...profile.education.flatMap((item) => [item.institution, item.qualification ?? "", item.fieldOfStudy ?? ""]),
      profile.interests ?? "",
      profile.summary ?? "",
    ];
    const supportingFacts = [...new Map([...startupCheck.facts, founderCheck.nameFact, ...contextFacts].map((fact) => [fact.id, fact])).values()];
    const contextFactIds = contextFacts.map((fact) => fact.id);
    const skillComponent = component("skills", profile.skills.map((item) => item.name), profile.skills.map((item) => ({ id: item.id, values: [item.name] })), startupContext, contextFactIds);
    const experienceComponent = component("experience", profile.experiences.flatMap((item) => [item.organization, item.role, item.description ?? ""]), profile.experiences.map((item) => ({ id: item.id, values: [item.organization, item.role, item.description ?? ""] })), startupContext, contextFactIds);
    const interestComponent = component("interests", [profile.interests ?? ""], [], startupContext, contextFactIds);
    const summaryComponent = component("summary", [profile.summary ?? ""], [], startupContext, contextFactIds);
    const roleComponent = component("founderRole", allProfileTerms, [
      ...profile.skills.map((item) => ({ id: item.id, values: [item.name] })),
      ...profile.experiences.map((item) => ({ id: item.id, values: [item.organization, item.role, item.description ?? ""] })),
      ...profile.education.map((item) => ({ id: item.id, values: [item.institution, item.qualification ?? "", item.fieldOfStudy ?? ""] })),
    ], [relationship.role], []);
    const educationComponent = component("education", profile.education.flatMap((item) => [item.institution, item.qualification ?? "", item.fieldOfStudy ?? ""]), profile.education.map((item) => ({ id: item.id, values: [item.institution, item.qualification ?? "", item.fieldOfStudy ?? ""] })), startupContext, contextFactIds);
    const components = { skills: skillComponent, experience: experienceComponent, interests: interestComponent, summary: summaryComponent, founderRole: roleComponent, education: educationComponent };
    const componentValues = Object.values(components);
    const activeComponents = componentValues.filter((item) => item.active);
    if (!activeComponents.length) {
      exclusions.push(exclusion("NO_USABLE_COMPARISON_SIGNALS", "No scoring component has usable confirmed profile and directory signals.", {
        ...common,
        relatedFactIds: supportingFacts.map((fact) => fact.id),
        relatedEvidenceIds: evidenceIds(supportingFacts),
      }));
      continue;
    }
    const weightTotal = activeComponents.reduce((total, item) => total + item.weight, 0);
    const weighted = activeComponents.reduce((total, item) => total + item.weight * item.matchedFraction!, 0);
    const score = Math.round((weighted / weightTotal) * 100);
    if (activeComponents.every((item) => item.matchedTerms.length === 0)) {
      exclusions.push(exclusion("ZERO_OVERLAP", "Usable profile and directory signals were compared, but none matched exactly.", {
        ...common,
        relatedFactIds: supportingFacts.map((fact) => fact.id),
        relatedEvidenceIds: evidenceIds(supportingFacts),
      }));
      continue;
    }
    const missingProfileSignals = [
      ...(profile.skills.length ? [] : ["confirmed skills"]),
      ...(profile.experiences.length ? [] : ["confirmed work experience"]),
      ...(profile.interests?.trim() ? [] : ["professional interests"]),
      ...(profile.summary?.trim() ? [] : ["profile summary"]),
      ...(profile.education.length ? [] : ["confirmed education"]),
    ];
    const explanation = matchExplanationSchema.parse({
      version: MATCH_EXPLANATION_VERSION,
      algorithmVersion: MATCHING_ALGORITHM_VERSION,
      score,
      evidenceCoverage: weightTotal / 100,
      components,
      profileSnapshot: {
        profileId: profile.id,
        summary: profile.summary,
        interests: profile.interests,
        skillIds: profile.skills.map((item) => item.id).sort(),
        experienceIds: profile.experiences.map((item) => item.id).sort(),
        educationIds: profile.education.map((item) => item.id).sort(),
      },
      selectedOpportunity: {
        founderId: founder.id,
        founderName: founder.name,
        startupId: startup.id,
        startupName: startup.name,
        founderStartupId: relationship.id,
        founderRole: relationship.role,
      },
      relationshipEvidence: relationshipEvidenceSnapshot(relationship.evidence),
      supportingFacts: supportingFacts.map(factSnapshot),
      missingProfileSignals,
      ignoredFacts,
      relationshipReviewLimitation: "Evidence linkage supports this role claim; the relationship model does not store curator review status.",
    });
    matches.push({ founderId: founder.id, score, explanation });
  }

  for (const founder of directory.founders) {
    if (!relationshipsByFounder.get(founder.id)?.length) {
      exclusions.push(exclusion("NO_FOUNDER_RELATIONSHIP", "Founder has no directory relationship to an eligible startup.", { founderId: founder.id }));
    }
  }
  for (const startup of directory.startups) {
    if (!directory.relationships.some((relationship) => relationship.startupId === startup.id)) {
      exclusions.push(exclusion("STARTUP_WITHOUT_FOUNDER_RELATIONSHIP", "Startup has no founder-startup relationship to rank.", { startupId: startup.id }));
    }
  }

  // MatchResult's unique (matchRunId, founderId) constraint defines founder-level results.
  const bestByFounder = new Map<string, ScoredFounderMatch>();
  for (const match of matches.sort(compareMatches)) {
    if (!bestByFounder.has(match.founderId)) bestByFounder.set(match.founderId, match);
  }
  return { matches: [...bestByFounder.values()].sort(compareMatches), exclusions };
}

export const MATCH_COMPONENT_KEYS = Object.keys(COMPONENT_WEIGHTS) as MatchComponentKey[];
