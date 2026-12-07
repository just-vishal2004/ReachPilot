import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectory = await mkdtemp(join(tmpdir(), "reachpilot-provenance-migration-"));
const testDatabaseUrl = `file:${join(temporaryDirectory, "migration.db")}`;
const testEnvironment = {
  ...process.env,
  DATABASE_URL: testDatabaseUrl,
  NODE_ENV: "test",
};

async function applyMigration(prisma, name) {
  const migrationSql = await readFile(
    join(projectRoot, "prisma", "migrations", name, "migration.sql"),
    "utf8",
  );
  const statements = migrationSql
    .split(";")
    .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
  for (const statement of statements) await prisma.$executeRawUnsafe(statement);
}

async function prepareLegacyDatabase() {
  process.env.DATABASE_URL = testDatabaseUrl;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    await applyMigration(prisma, "20261206095817_init_reachpilot");
    await applyMigration(prisma, "20261206165000_add_resume_confirmation_timestamp");

    await prisma.$executeRawUnsafe(
      `INSERT INTO "Source" ("id", "sourceType", "title", "url", "accessedAt")
       VALUES ('legacy-source', 'TEST_FIXTURE', 'Synthetic legacy source', 'https://example.test/legacy', CURRENT_TIMESTAMP)`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Evidence" ("id", "sourceId", "excerpt")
       VALUES ('legacy-evidence', 'legacy-source', 'Synthetic legacy excerpt')`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Startup" ("id", "name", "updatedAt")
       VALUES ('legacy-startup', 'Legacy Synthetic Startup', CURRENT_TIMESTAMP)`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "StartupFact" ("id", "startupId", "key", "value", "status", "evidenceId", "updatedAt")
       VALUES ('legacy-startup-name', 'legacy-startup', 'name', 'Legacy Synthetic Startup', 'CURRENT', 'legacy-evidence', CURRENT_TIMESTAMP)`,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "Startup" SET "selectedNameFactId" = 'legacy-startup-name' WHERE "id" = 'legacy-startup'`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Founder" ("id", "name", "updatedAt")
       VALUES ('legacy-founder', 'Legacy Synthetic Founder', CURRENT_TIMESTAMP)`,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "FounderFact" ("id", "founderId", "key", "value", "status", "evidenceId", "updatedAt")
       VALUES ('legacy-founder-name', 'legacy-founder', 'name', 'Legacy Synthetic Founder', 'CURRENT', 'legacy-evidence', CURRENT_TIMESTAMP)`,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "Founder" SET "selectedNameFactId" = 'legacy-founder-name' WHERE "id" = 'legacy-founder'`,
    );

    await applyMigration(prisma, "20261206190000_add_fact_provenance");
    await applyMigration(prisma, "20261206200000_require_explicit_fact_provenance");
  } finally {
    await prisma.$disconnect();
  }
}

function runVitest() {
  return new Promise((resolveRun, rejectRun) => {
    const vitestCommand = join(projectRoot, "node_modules", ".bin", "vitest");
    const child = spawn(
      vitestCommand,
      ["run", "src/modules/directory/provenance-migration.test.ts", "--maxWorkers=1"],
      { cwd: projectRoot, env: testEnvironment, stdio: "inherit" },
    );
    child.once("error", rejectRun);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

try {
  await prepareLegacyDatabase();
  process.exitCode = await runVitest();
} catch (error) {
  console.error("Could not run provenance migration tests against the temporary database.", error);
  process.exitCode = 1;
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
