import { Prisma, type FounderStartup } from "@prisma/client";
import { z } from "zod";

import { prisma } from "@/lib/prisma";
import { factProvenanceSchema, provenanceForDatabase } from "./provenance";

const factInputSchema = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1),
  evidenceId: z.string().trim().min(1),
}).strict().and(factProvenanceSchema);

const initialNameSchema = z.object({
  name: z.string().trim().min(1),
  evidenceId: z.string().trim().min(1),
  id: z.string().trim().min(1).optional(),
}).strict().and(factProvenanceSchema);

const founderStartupInputSchema = z.object({
  role: z.string().trim().min(1).max(160),
  evidenceId: z.string().trim().min(1),
});

const factStatusSchema = z.enum(["CURRENT", "STALE", "CONFLICTED"]);

const CURRENT = "CURRENT";
const STALE = "STALE";
const CONFLICTED = "CONFLICTED";

export type DirectoryTransaction = Prisma.TransactionClient;

function validateFactStatuses(facts: { status: string }[]) {
  for (const fact of facts) {
    factStatusSchema.parse(fact.status);
  }
}

async function inTransaction<T>(
  transaction: DirectoryTransaction | undefined,
  operation: (tx: DirectoryTransaction) => Promise<T>,
) {
  return transaction ? operation(transaction) : prisma.$transaction(operation);
}

async function requireEvidence(tx: DirectoryTransaction, evidenceId: string) {
  const evidence = await tx.evidence.findUnique({
    where: { id: evidenceId },
    select: { id: true, source: { select: { id: true } } },
  });
  if (!evidence?.source) {
    throw new Error("Fact evidence must reference evidence from a valid source.");
  }
}

export async function createStartup(
  input: z.input<typeof initialNameSchema> & { id?: string },
  transaction?: DirectoryTransaction,
) {
  const { name, evidenceId, id, ...provenance } = initialNameSchema.parse(input);

  return inTransaction(transaction, async (tx) => {
    await requireEvidence(tx, evidenceId);
    const startup = await tx.startup.create({
      data: { ...(id ? { id } : {}), name, selectedNameFactId: null },
    });
    const nameFact = await tx.startupFact.create({
      data: {
        startupId: startup.id,
        key: "name",
        value: name,
        evidenceId,
        ...provenanceForDatabase(provenance),
        status: CURRENT,
      },
    });

    return tx.startup.update({
      where: { id: startup.id },
      data: { selectedNameFactId: nameFact.id },
      include: { selectedNameFact: true },
    });
  });
}

export async function createFounder(
  input: z.input<typeof initialNameSchema> & { id?: string },
  transaction?: DirectoryTransaction,
) {
  const { name, evidenceId, id, ...provenance } = initialNameSchema.parse(input);

  return inTransaction(transaction, async (tx) => {
    await requireEvidence(tx, evidenceId);
    const founder = await tx.founder.create({
      data: { ...(id ? { id } : {}), name, selectedNameFactId: null },
    });
    const nameFact = await tx.founderFact.create({
      data: {
        founderId: founder.id,
        key: "name",
        value: name,
        evidenceId,
        ...provenanceForDatabase(provenance),
        status: CURRENT,
      },
    });

    return tx.founder.update({
      where: { id: founder.id },
      data: { selectedNameFactId: nameFact.id },
      include: { selectedNameFact: true },
    });
  });
}

async function recordStartupFactInTransaction(
  tx: DirectoryTransaction,
  startupId: string,
  factInput: z.output<typeof factInputSchema>,
) {
  await tx.startup.findUniqueOrThrow({ where: { id: startupId }, select: { id: true } });
  await requireEvidence(tx, factInput.evidenceId);
  const facts = await tx.startupFact.findMany({ where: { startupId, key: factInput.key } });
  validateFactStatuses(facts);
  const currentFacts = facts.filter((fact) => fact.status === CURRENT);
  const hasOpenConflict = facts.some((fact) => fact.status === CONFLICTED);
  const currentValues = new Set(currentFacts.map((fact) => fact.value));
  if (currentValues.size > 1) {
    throw new Error(`Multiple current startup facts exist for ${startupId}/${factInput.key}.`);
  }

  const conflictsWithCurrent = [...currentValues].some((value) => value !== factInput.value);
  const isConflict = hasOpenConflict || conflictsWithCurrent;

  if (!isConflict && currentFacts.length > 0) {
    await tx.startupFact.updateMany({
      where: { startupId, key: factInput.key, status: CURRENT },
      data: { status: STALE, staleAt: new Date() },
    });
  }

  const fact = await tx.startupFact.create({
    data: {
      startupId,
      ...factInput,
      ...provenanceForDatabase(factInput),
      status: isConflict ? CONFLICTED : CURRENT,
    },
  });

  if (!isConflict && factInput.key === "name") {
    await tx.startup.update({
      where: { id: startupId },
      data: { name: fact.value, selectedNameFactId: fact.id },
    });
  }

  return fact;
}

export async function recordStartupFact(
  startupId: string,
  input: z.input<typeof factInputSchema>,
  transaction?: DirectoryTransaction,
) {
  const factInput = factInputSchema.parse(input);
  return inTransaction(transaction, (tx) => recordStartupFactInTransaction(tx, startupId, factInput));
}

async function recordFounderFactInTransaction(
  tx: DirectoryTransaction,
  founderId: string,
  factInput: z.output<typeof factInputSchema>,
) {
  await tx.founder.findUniqueOrThrow({ where: { id: founderId }, select: { id: true } });
  await requireEvidence(tx, factInput.evidenceId);
  const facts = await tx.founderFact.findMany({ where: { founderId, key: factInput.key } });
  validateFactStatuses(facts);
  const currentFacts = facts.filter((fact) => fact.status === CURRENT);
  const hasOpenConflict = facts.some((fact) => fact.status === CONFLICTED);
  const currentValues = new Set(currentFacts.map((fact) => fact.value));
  if (currentValues.size > 1) {
    throw new Error(`Multiple current founder facts exist for ${founderId}/${factInput.key}.`);
  }

  const conflictsWithCurrent = [...currentValues].some((value) => value !== factInput.value);
  const isConflict = hasOpenConflict || conflictsWithCurrent;

  if (!isConflict && currentFacts.length > 0) {
    await tx.founderFact.updateMany({
      where: { founderId, key: factInput.key, status: CURRENT },
      data: { status: STALE, staleAt: new Date() },
    });
  }

  const fact = await tx.founderFact.create({
    data: {
      founderId,
      ...factInput,
      ...provenanceForDatabase(factInput),
      status: isConflict ? CONFLICTED : CURRENT,
    },
  });

  if (!isConflict && factInput.key === "name") {
    await tx.founder.update({
      where: { id: founderId },
      data: { name: fact.value, selectedNameFactId: fact.id },
    });
  }

  return fact;
}

export async function recordFounderFact(
  founderId: string,
  input: z.input<typeof factInputSchema>,
  transaction?: DirectoryTransaction,
) {
  const factInput = factInputSchema.parse(input);
  return inTransaction(transaction, (tx) => recordFounderFactInTransaction(tx, founderId, factInput));
}

async function selectCurrentStartupFactInTransaction(
  tx: DirectoryTransaction,
  startupId: string,
  factId: string,
) {
  const selected = await tx.startupFact.findFirstOrThrow({ where: { id: factId, startupId } });
  factStatusSchema.parse(selected.status);
  const resolvedAt = new Date();
  await tx.startupFact.updateMany({
    where: {
      startupId: selected.startupId,
      key: selected.key,
      id: { not: selected.id },
      status: { in: [CURRENT, CONFLICTED] },
    },
    data: { status: STALE, staleAt: resolvedAt },
  });
  const fact = await tx.startupFact.update({
    where: { id: selected.id },
    data: { status: CURRENT, staleAt: null },
  });
  if (fact.key === "name") {
    await tx.startup.update({
      where: { id: fact.startupId },
      data: { name: fact.value, selectedNameFactId: fact.id },
    });
  }
  return fact;
}

export async function selectCurrentStartupFact(
  startupId: string,
  factId: string,
  transaction?: DirectoryTransaction,
) {
  return inTransaction(transaction, (tx) => selectCurrentStartupFactInTransaction(tx, startupId, factId));
}

async function selectCurrentFounderFactInTransaction(
  tx: DirectoryTransaction,
  founderId: string,
  factId: string,
) {
  const selected = await tx.founderFact.findFirstOrThrow({ where: { id: factId, founderId } });
  factStatusSchema.parse(selected.status);
  const resolvedAt = new Date();
  await tx.founderFact.updateMany({
    where: {
      founderId: selected.founderId,
      key: selected.key,
      id: { not: selected.id },
      status: { in: [CURRENT, CONFLICTED] },
    },
    data: { status: STALE, staleAt: resolvedAt },
  });
  const fact = await tx.founderFact.update({
    where: { id: selected.id },
    data: { status: CURRENT, staleAt: null },
  });
  if (fact.key === "name") {
    await tx.founder.update({
      where: { id: fact.founderId },
      data: { name: fact.value, selectedNameFactId: fact.id },
    });
  }
  return fact;
}

export async function selectCurrentFounderFact(
  founderId: string,
  factId: string,
  transaction?: DirectoryTransaction,
) {
  return inTransaction(transaction, (tx) => selectCurrentFounderFactInTransaction(tx, founderId, factId));
}

async function recordFounderStartupInTransaction(
  tx: DirectoryTransaction,
  founderId: string,
  startupId: string,
  input: z.output<typeof founderStartupInputSchema>,
) {
  await tx.founder.findUniqueOrThrow({ where: { id: founderId }, select: { id: true } });
  await tx.startup.findUniqueOrThrow({ where: { id: startupId }, select: { id: true } });
  await requireEvidence(tx, input.evidenceId);
  const relations = await tx.founderStartup.findMany({ where: { founderId, startupId } });
  validateFactStatuses(relations);
  const sameRole = relations.find(
    (relation) =>
      relation.status !== STALE &&
      relation.role.trim().toLocaleLowerCase() === input.role.toLocaleLowerCase(),
  );
  if (sameRole) return sameRole;

  const current = relations.filter((relation) => relation.status === CURRENT);
  if (new Set(current.map((relation) => relation.role)).size > 1) {
    throw new Error(`Multiple current founder-startup roles exist for ${founderId}/${startupId}.`);
  }
  const isConflict =
    relations.some((relation) => relation.status === CONFLICTED) ||
    current.some((relation) => relation.role !== input.role);

  if (!isConflict && current.length > 0) {
    await tx.founderStartup.updateMany({
      where: { founderId, startupId, status: CURRENT },
      data: { status: STALE, staleAt: new Date() },
    });
  }

  return tx.founderStartup.create({
    data: {
      founderId,
      startupId,
      role: input.role,
      evidenceId: input.evidenceId,
      status: isConflict ? CONFLICTED : CURRENT,
    },
  });
}

export async function recordFounderStartup(
  founderId: string,
  startupId: string,
  input: z.input<typeof founderStartupInputSchema>,
  transaction?: DirectoryTransaction,
): Promise<FounderStartup> {
  const relationInput = founderStartupInputSchema.parse(input);
  return inTransaction(transaction, (tx) =>
    recordFounderStartupInTransaction(tx, founderId, startupId, relationInput),
  );
}

async function selectCurrentFounderStartupInTransaction(
  tx: DirectoryTransaction,
  founderId: string,
  startupId: string,
  relationshipId: string,
) {
  const selected = await tx.founderStartup.findFirstOrThrow({
    where: { id: relationshipId, founderId, startupId },
  });
  factStatusSchema.parse(selected.status);
  const resolvedAt = new Date();
  await tx.founderStartup.updateMany({
    where: {
      founderId,
      startupId,
      id: { not: selected.id },
      status: { in: [CURRENT, CONFLICTED] },
    },
    data: { status: STALE, staleAt: resolvedAt },
  });
  return tx.founderStartup.update({
    where: { id: selected.id },
    data: { status: CURRENT, staleAt: null },
  });
}

export async function selectCurrentFounderStartup(
  founderId: string,
  startupId: string,
  relationshipId: string,
  transaction?: DirectoryTransaction,
) {
  return inTransaction(transaction, (tx) =>
    selectCurrentFounderStartupInTransaction(tx, founderId, startupId, relationshipId),
  );
}
