import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-provenance-migration-")) {
    throw new Error("Run this suite with npm run test:provenance-migration to use its isolated database.");
  }
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("fact provenance SQLite migration", () => {
  it("backfills legacy facts as UNKNOWN and preserves rows and references", async () => {
    const startupFact = await prisma.startupFact.findUniqueOrThrow({ where: { id: "legacy-startup-name" } });
    const founderFact = await prisma.founderFact.findUniqueOrThrow({ where: { id: "legacy-founder-name" } });

    expect(startupFact).toMatchObject({
      startupId: "legacy-startup",
      key: "name",
      value: "Legacy Synthetic Startup",
      status: "CURRENT",
      evidenceId: "legacy-evidence",
      provenance: "UNKNOWN",
      derivationRule: null,
      derivationNote: null,
      curatorReviewedAt: null,
    });
    expect(founderFact).toMatchObject({
      founderId: "legacy-founder",
      key: "name",
      value: "Legacy Synthetic Founder",
      status: "CURRENT",
      evidenceId: "legacy-evidence",
      provenance: "UNKNOWN",
      derivationRule: null,
      derivationNote: null,
      curatorReviewedAt: null,
    });

    const startup = await prisma.startup.findUniqueOrThrow({
      where: { id: "legacy-startup" },
      include: { selectedNameFact: true },
    });
    const founder = await prisma.founder.findUniqueOrThrow({
      where: { id: "legacy-founder" },
      include: { selectedNameFact: true },
    });
    expect(startup.selectedNameFact?.id).toBe(startupFact.id);
    expect(founder.selectedNameFact?.id).toBe(founderFact.id);

    const foreignKeyViolations = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      "PRAGMA foreign_key_check",
    );
    expect(foreignKeyViolations).toEqual([]);
  });

  it("has required provenance columns with no database default", async () => {
    const requiredIndexes = {
      StartupFact: ["StartupFact_startupId_key_status_idx", "StartupFact_evidenceId_idx"],
      FounderFact: ["FounderFact_founderId_key_status_idx", "FounderFact_evidenceId_idx"],
    };
    for (const table of ["StartupFact", "FounderFact"] as const) {
      const columns = await prisma.$queryRawUnsafe<Array<{
        name: string;
        notnull: bigint;
        dflt_value: string | null;
      }>>(`PRAGMA table_info("${table}")`);
      const provenance = columns.find((column) => column.name === "provenance");
      expect(provenance?.notnull).toBe(BigInt(1));
      expect(provenance?.dflt_value).toBeNull();

      const indexes = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA index_list("${table}")`);
      expect(indexes.map((index) => index.name)).toEqual(expect.arrayContaining(requiredIndexes[table]));
    }
  });

  it("rejects a direct SQL insert that omits provenance", async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "StartupFact" ("id", "startupId", "key", "value", "status", "evidenceId", "updatedAt")
         VALUES ('omitted-provenance', 'legacy-startup', 'sector', 'Synthetic sector', 'CURRENT', 'legacy-evidence', CURRENT_TIMESTAMP)`,
      ),
    ).rejects.toThrow(/provenance/i);

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "FounderFact" ("id", "founderId", "key", "value", "status", "evidenceId", "updatedAt")
         VALUES ('omitted-founder-provenance', 'legacy-founder', 'name', 'Another Synthetic Name', 'CURRENT', 'legacy-evidence', CURRENT_TIMESTAMP)`,
      ),
    ).rejects.toThrow(/provenance/i);

    expect(await prisma.startupFact.findUnique({ where: { id: "omitted-provenance" } })).toBeNull();
    expect(await prisma.founderFact.findUnique({ where: { id: "omitted-founder-provenance" } })).toBeNull();
  });
});
