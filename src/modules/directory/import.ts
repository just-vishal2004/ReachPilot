import { createHash } from "node:crypto";

import { z } from "zod";

import { prisma } from "@/lib/prisma";

import {
  createFounder,
  createStartup,
  recordFounderFact,
  recordFounderStartup,
  recordStartupFact,
  type DirectoryTransaction,
} from "./facts";
import { provenanceForDatabase, type FactProvenanceInput } from "./provenance";
import {
  canonicalizePublicWebsite,
  directoryManifestSchema,
  type DirectoryManifest,
} from "./import-schema";

type RejectedRecord = {
  ref?: string;
  path?: string;
  reason: string;
};

export type DirectoryImportEntry = {
  type: "source" | "evidence" | "startup" | "founder" | "startupFact" | "founderFact" | "founderStartup";
  ref: string;
  recordId?: string;
  key?: string;
};

export type DirectoryImportSummary = {
  committed: boolean;
  created: DirectoryImportEntry[];
  skipped: DirectoryImportEntry[];
  conflicted: DirectoryImportEntry[];
  rejected: RejectedRecord[];
};

function emptySummary(): DirectoryImportSummary {
  return { committed: false, created: [], skipped: [], conflicted: [], rejected: [] };
}

function validationRejections(error: z.ZodError): RejectedRecord[] {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    reason: issue.message,
  }));
}

function canonicalSourceUrl(value: string) {
  const url = new URL(value);
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) {
    url.port = "";
  }
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/$/, "");
  return url.toString();
}

function sourceUrlMatches(left: string, right: string) {
  try {
    return canonicalSourceUrl(left) === canonicalSourceUrl(right);
  } catch {
    return false;
  }
}

function deterministicFounderId(curatorRef: string) {
  const digest = createHash("sha256").update(`reachpilot-directory-founder:${curatorRef}`).digest("hex").slice(0, 32);
  return `directory-founder-${digest}`;
}

function websiteDomainClaims(startup: DirectoryManifest["startups"][number]) {
  return startup.claims.filter((claim) => claim.key === "website");
}

function getStartupDomain(startup: DirectoryManifest["startups"][number]) {
  const domains = new Set(websiteDomainClaims(startup).map((claim) => canonicalizePublicWebsite(claim.value)));
  if (domains.size !== 1) {
    throw new Error(`Startup ${startup.ref} must have one curator-reviewed website domain.`);
  }
  return [...domains][0];
}

type StartupResolution = {
  record: DirectoryManifest["startups"][number];
  id: string | null;
  domain: string;
};

type FounderResolution = {
  record: DirectoryManifest["founders"][number];
  id: string;
};

function addEntry(
  summary: DirectoryImportSummary,
  bucket: "created" | "skipped" | "conflicted",
  entry: DirectoryImportEntry,
) {
  summary[bucket].push(entry);
}

async function resolveEntities(
  tx: DirectoryTransaction,
  manifest: DirectoryManifest,
): Promise<{ startups: StartupResolution[]; founders: FounderResolution[]; rejected: RejectedRecord[] }> {
  const rejected: RejectedRecord[] = [];
  const sourceKeys = new Map<string, { title: string; sourceType: string; ref: string }>();
  for (const source of manifest.sources) {
    const key = `${canonicalSourceUrl(source.url)}\u0000${new Date(source.accessedAt).toISOString()}`;
    const previous = sourceKeys.get(key);
    if (previous && (previous.title !== source.title || previous.sourceType !== source.sourceType)) {
      rejected.push({ ref: source.ref, reason: "The same page visit has conflicting source title or source type metadata." });
    } else {
      sourceKeys.set(key, { title: source.title, sourceType: source.sourceType, ref: source.ref });
    }

    const rowsAtDate = await tx.source.findMany({ where: { accessedAt: new Date(source.accessedAt) } });
    const existing = rowsAtDate.find((candidate) => sourceUrlMatches(candidate.url, source.url));
    if (existing && (existing.title !== source.title || existing.sourceType !== source.sourceType)) {
      rejected.push({ ref: source.ref, reason: "Stored source metadata conflicts with this page visit." });
    }
  }

  // Only source-stated websites or non-legacy facts with an explicit curator
  // review timestamp are identity keys. UNKNOWN/unreviewed matches are tracked
  // separately and require manual resolution instead of an automatic merge.
  const websiteFacts = await tx.startupFact.findMany({
    where: { key: "website", status: { in: ["CURRENT", "CONFLICTED"] } },
    select: { startupId: true, value: true, status: true, provenance: true, curatorReviewedAt: true },
  });
  const currentByDomain = new Map<string, Set<string>>();
  const conflictedByDomain = new Map<string, Set<string>>();
  const ambiguousByDomain = new Map<string, Set<string>>();

  for (const fact of websiteFacts) {
    try {
      const domain = canonicalizePublicWebsite(fact.value);
      const isIdentityEligible =
        fact.provenance === "SOURCE_STATED" ||
        ((fact.provenance === "NORMALIZED" || fact.provenance === "INFERRED") &&
          fact.curatorReviewedAt !== null);
      const target = fact.status === "CONFLICTED"
        ? conflictedByDomain
        : isIdentityEligible
          ? currentByDomain
          : ambiguousByDomain;
      const ids = target.get(domain) ?? new Set<string>();
      ids.add(fact.startupId);
      target.set(domain, ids);
    } catch {
      // Invalid legacy values cannot be used as identity keys.
    }
  }

  const startups: StartupResolution[] = [];
  for (const record of manifest.startups) {
    const domain = getStartupDomain(record);
    const currentIds = [...(currentByDomain.get(domain) ?? [])];
    const conflictedIds = [...(conflictedByDomain.get(domain) ?? [])];
    const ambiguousIds = [...(ambiguousByDomain.get(domain) ?? [])].filter((id) => !currentIds.includes(id));
    let explicitId: string | undefined;

    if (record.existingId) {
      const existing = await tx.startup.findUnique({ where: { id: record.existingId }, select: { id: true } });
      if (!existing) {
        rejected.push({ ref: record.ref, reason: "The explicit startup ID does not exist." });
        continue;
      }
      explicitId = existing.id;
    }

    if (conflictedIds.length > 0) {
      rejected.push({ ref: record.ref, reason: "This domain has an unresolved website conflict; review it before importing." });
      continue;
    }
    if (
      ambiguousIds.length > 0 &&
      (ambiguousIds.length !== 1 || !explicitId || explicitId !== ambiguousIds[0])
    ) {
      rejected.push({
        ref: record.ref,
        reason: "A matching website fact has unknown or unreviewed provenance; provide an explicit startup ID after manual identity review.",
      });
      continue;
    }
    if (currentIds.length > 1) {
      rejected.push({ ref: record.ref, reason: "More than one startup currently claims this domain; manual resolution is required." });
      continue;
    }

    const domainId = currentIds[0];
    if (explicitId && domainId && explicitId !== domainId) {
      rejected.push({ ref: record.ref, reason: "The explicit startup ID conflicts with the current website-domain identity." });
      continue;
    }
    startups.push({ record, id: explicitId ?? domainId ?? null, domain });
  }

  const founderResolutions: FounderResolution[] = [];
  for (const record of manifest.founders) {
    if (record.existingId) {
      const existing = await tx.founder.findUnique({ where: { id: record.existingId }, select: { id: true } });
      if (!existing) {
        rejected.push({ ref: record.ref, reason: "The explicit founder ID does not exist." });
        continue;
      }
      founderResolutions.push({ record, id: existing.id });
      continue;
    }

    const id = deterministicFounderId(record.ref);
    const prior = await tx.founder.findUnique({ where: { id }, select: { id: true } });
    // The opaque, stable curator reference is an explicit identity key. Names
    // are never used to discover or merge founder records.
    founderResolutions.push({ record, id: prior?.id ?? id });
  }

  return { startups, founders: founderResolutions, rejected };
}

async function getOrCreateSource(
  tx: DirectoryTransaction,
  source: DirectoryManifest["sources"][number],
  summary: DirectoryImportSummary,
) {
  const accessedAt = new Date(source.accessedAt);
  const urlKey = canonicalSourceUrl(source.url);
  const existingAtDate = await tx.source.findMany({ where: { accessedAt } });
  const existing = existingAtDate.find((candidate) => sourceUrlMatches(candidate.url, urlKey));
  if (existing) {
    if (existing.title !== source.title || existing.sourceType !== source.sourceType) {
      throw new Error(`Source metadata differs for ${source.ref} at the same URL and access time.`);
    }
    addEntry(summary, "skipped", { type: "source", ref: source.ref, recordId: existing.id });
    return existing.id;
  }

  const created = await tx.source.create({
    data: {
      sourceType: source.sourceType,
      title: source.title,
      url: source.url,
      accessedAt,
    },
  });
  addEntry(summary, "created", { type: "source", ref: source.ref, recordId: created.id });
  return created.id;
}

async function getOrCreateEvidence(
  tx: DirectoryTransaction,
  evidence: DirectoryManifest["evidence"][number],
  sourceId: string,
  summary: DirectoryImportSummary,
) {
  const excerpt = evidence.excerpt.trim();
  const locator = evidence.locator?.trim() || null;
  const existing = await tx.evidence.findFirst({
    where: { sourceId, excerpt, locator },
    select: { id: true },
  });
  if (existing) {
    addEntry(summary, "skipped", { type: "evidence", ref: evidence.ref, recordId: existing.id });
    return existing.id;
  }

  const created = await tx.evidence.create({ data: { sourceId, excerpt, locator } });
  addEntry(summary, "created", { type: "evidence", ref: evidence.ref, recordId: created.id });
  return created.id;
}

async function hasExactStartupFact(
  tx: DirectoryTransaction,
  startupId: string,
  key: string,
  value: string,
  evidenceId: string,
  provenance: FactProvenanceInput,
) {
  const provenanceData = provenanceForDatabase(provenance);
  return Boolean(
    await tx.startupFact.findFirst({
      where: { startupId, key, value, evidenceId, ...provenanceData },
      select: { id: true },
    }),
  );
}

async function hasExactFounderFact(
  tx: DirectoryTransaction,
  founderId: string,
  key: string,
  value: string,
  evidenceId: string,
  provenance: FactProvenanceInput,
) {
  const provenanceData = provenanceForDatabase(provenance);
  return Boolean(
    await tx.founderFact.findFirst({
      where: { founderId, key, value, evidenceId, ...provenanceData },
      select: { id: true },
    }),
  );
}

async function importInTransaction(
  tx: DirectoryTransaction,
  manifest: DirectoryManifest,
): Promise<DirectoryImportSummary> {
  const summary = emptySummary();

  // Resolve all explicit identities and domain collisions before the first write.
  const resolution = await resolveEntities(tx, manifest);
  if (resolution.rejected.length > 0) {
    summary.rejected.push(...resolution.rejected);
    return summary;
  }

  const sourcesByRef = new Map<string, string>();
  const evidenceByRef = new Map<string, string>();
  for (const source of manifest.sources) {
    sourcesByRef.set(source.ref, await getOrCreateSource(tx, source, summary));
  }
  for (const evidence of manifest.evidence) {
    const sourceId = sourcesByRef.get(evidence.sourceRef);
    if (!sourceId) throw new Error(`Validated source reference is missing for ${evidence.ref}.`);
    evidenceByRef.set(evidence.ref, await getOrCreateEvidence(tx, evidence, sourceId, summary));
  }

  const startupsByRef = new Map<string, string>();
  for (const item of resolution.startups) {
    const evidenceId = evidenceByRef.get(item.record.nameEvidenceRef);
    if (!evidenceId) throw new Error(`Validated startup name evidence is missing for ${item.record.ref}.`);

    if (item.id) {
      startupsByRef.set(item.record.ref, item.id);
      addEntry(summary, "skipped", { type: "startup", ref: item.record.ref, recordId: item.id });
      const exactName = await hasExactStartupFact(
        tx, item.id, "name", item.record.name, evidenceId, item.record.nameProvenance,
      );
      if (!exactName) {
        const fact = await recordStartupFact(item.id, {
          key: "name", value: item.record.name, evidenceId, ...item.record.nameProvenance,
        }, tx);
        addEntry(summary, fact.status === "CONFLICTED" ? "conflicted" : "created", {
          type: "startupFact", ref: item.record.ref, recordId: fact.id, key: "name",
        });
      } else {
        addEntry(summary, "skipped", { type: "startupFact", ref: item.record.ref, key: "name" });
      }
      continue;
    }

    const created = await createStartup({
      name: item.record.name, evidenceId, ...item.record.nameProvenance,
    }, tx);
    startupsByRef.set(item.record.ref, created.id);
    addEntry(summary, "created", { type: "startup", ref: item.record.ref, recordId: created.id });
    addEntry(summary, "created", {
      type: "startupFact", ref: item.record.ref, recordId: created.selectedNameFact?.id, key: "name",
    });
  }

  const foundersByRef = new Map<string, string>();
  for (const item of resolution.founders) {
    const evidenceId = evidenceByRef.get(item.record.nameEvidenceRef);
    if (!evidenceId) throw new Error(`Validated founder name evidence is missing for ${item.record.ref}.`);
    const exists = await tx.founder.findUnique({ where: { id: item.id }, select: { id: true } });
    if (exists) {
      foundersByRef.set(item.record.ref, exists.id);
      addEntry(summary, "skipped", { type: "founder", ref: item.record.ref, recordId: exists.id });
      if (await hasExactFounderFact(
        tx, exists.id, "name", item.record.name, evidenceId, item.record.nameProvenance,
      )) {
        addEntry(summary, "skipped", { type: "founderFact", ref: item.record.ref, key: "name" });
      } else {
        const fact = await recordFounderFact(exists.id, {
          key: "name", value: item.record.name, evidenceId, ...item.record.nameProvenance,
        }, tx);
        addEntry(summary, fact.status === "CONFLICTED" ? "conflicted" : "created", {
          type: "founderFact", ref: item.record.ref, recordId: fact.id, key: "name",
        });
      }
      continue;
    }

    const created = await createFounder({
      id: item.id, name: item.record.name, evidenceId, ...item.record.nameProvenance,
    }, tx);
    foundersByRef.set(item.record.ref, created.id);
    addEntry(summary, "created", { type: "founder", ref: item.record.ref, recordId: created.id });
    addEntry(summary, "created", {
      type: "founderFact", ref: item.record.ref, recordId: created.selectedNameFact?.id, key: "name",
    });
  }

  for (const item of resolution.startups) {
    const startupId = startupsByRef.get(item.record.ref);
    if (!startupId) throw new Error(`Validated startup reference is missing for ${item.record.ref}.`);
    for (const claim of item.record.claims) {
      const evidenceId = evidenceByRef.get(claim.evidenceRef);
      if (!evidenceId) throw new Error(`Validated claim evidence is missing for ${item.record.ref}.`);

      // createStartup already records the selected name with its evidence.
      const sameAsInitialName =
        claim.key === "name" &&
        claim.value === item.record.name &&
        claim.evidenceRef === item.record.nameEvidenceRef &&
        JSON.stringify(claim.provenance) === JSON.stringify(item.record.nameProvenance);
      if (sameAsInitialName) {
        addEntry(summary, "skipped", { type: "startupFact", ref: item.record.ref, key: "name" });
        continue;
      }
      if (await hasExactStartupFact(tx, startupId, claim.key, claim.value, evidenceId, claim.provenance)) {
        addEntry(summary, "skipped", { type: "startupFact", ref: item.record.ref, key: claim.key });
        continue;
      }

      const fact = await recordStartupFact(
        startupId,
        { key: claim.key, value: claim.value, evidenceId, ...claim.provenance },
        tx,
      );
      addEntry(summary, fact.status === "CONFLICTED" ? "conflicted" : "created", {
        type: "startupFact", ref: item.record.ref, recordId: fact.id, key: claim.key,
      });
    }
  }

  for (const item of resolution.founders) {
    const founderId = foundersByRef.get(item.record.ref);
    if (!founderId) throw new Error(`Validated founder reference is missing for ${item.record.ref}.`);
    // There is currently only the required evidence-backed name fact for founders.
    const evidenceId = evidenceByRef.get(item.record.nameEvidenceRef);
    if (!evidenceId) throw new Error(`Validated founder name evidence is missing for ${item.record.ref}.`);
    if (await hasExactFounderFact(
      tx, founderId, "name", item.record.name, evidenceId, item.record.nameProvenance,
    )) continue;
    // New founders were just created with this name fact; existing founders were
    // handled during identity resolution above.
  }

  const processedRelationships = new Set<string>();
  for (const relationship of manifest.founderStartups) {
    const founderId = foundersByRef.get(relationship.founderRef);
    const startupId = startupsByRef.get(relationship.startupRef);
    const evidenceId = evidenceByRef.get(relationship.evidenceRef);
    if (!founderId || !startupId || !evidenceId) {
      throw new Error(`A validated relationship reference could not be resolved for ${relationship.ref}.`);
    }
    // FounderStartup is an evidence-backed relationship assertion, not a
    // StartupFact/FounderFact attribute. Curators must inspect this evidence
    // before import; do not call its role SOURCE_STATED without direct support.
    const relationKey = `${founderId}\u0000${startupId}\u0000${relationship.role.trim().toLocaleLowerCase()}`;
    if (processedRelationships.has(relationKey)) {
      addEntry(summary, "skipped", { type: "founderStartup", ref: relationship.ref });
      continue;
    }
    processedRelationships.add(relationKey);

    const existing = await tx.founderStartup.findMany({ where: { founderId, startupId } });
    const sameRole = existing.find(
      (record) => record.role.trim().toLocaleLowerCase() === relationship.role.trim().toLocaleLowerCase(),
    );
    if (sameRole && sameRole.evidenceId === evidenceId) {
      addEntry(
        summary,
        sameRole.status === "CONFLICTED" ? "conflicted" : "skipped",
        { type: "founderStartup", ref: relationship.ref, recordId: sameRole.id },
      );
      continue;
    }

    const record = await recordFounderStartup(
      founderId,
      startupId,
      { role: relationship.role, evidenceId },
      tx,
    );
    addEntry(summary, record.status === "CONFLICTED" ? "conflicted" : "created", {
      type: "founderStartup", ref: relationship.ref, recordId: record.id,
    });
  }

  summary.committed = true;
  return summary;
}

export async function importDirectoryManifest(input: unknown): Promise<DirectoryImportSummary> {
  const parsed = directoryManifestSchema.safeParse(input);
  if (!parsed.success) {
    const rejected = emptySummary();
    rejected.rejected.push(...validationRejections(parsed.error));
    return rejected;
  }

  try {
    return await prisma.$transaction((tx) => importInTransaction(tx, parsed.data));
  } catch (error) {
    // Database failures are intentionally not converted into a committed summary:
    // the transaction has rolled back and callers can report a safe generic error.
    throw error;
  }
}

export async function importDirectoryManifestInTransaction(
  input: unknown,
  transaction: DirectoryTransaction,
) {
  const parsed = directoryManifestSchema.safeParse(input);
  if (!parsed.success) {
    const rejected = emptySummary();
    rejected.rejected.push(...validationRejections(parsed.error));
    return rejected;
  }
  return importInTransaction(transaction, parsed.data);
}

export type { DirectoryManifest };
