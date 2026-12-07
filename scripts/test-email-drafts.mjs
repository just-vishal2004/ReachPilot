import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectory = await mkdtemp(join(tmpdir(), "reachpilot-email-drafts-"));
const testDatabaseUrl = `file:${join(temporaryDirectory, "email-drafts.db")}`;
const testEnvironment = { ...process.env, DATABASE_URL: testDatabaseUrl, NODE_ENV: "test" };

function runVitest() {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(join(projectRoot, "node_modules", ".bin", "vitest"), ["run", "src/modules/email/drafts.test.ts", "--maxWorkers=1"], {
      cwd: projectRoot, env: testEnvironment, stdio: "inherit",
    });
    child.once("error", rejectRun);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

async function applyMigrations() {
  process.env.DATABASE_URL = testDatabaseUrl;
  const { PrismaClient } = await import("@prisma/client");
  const client = new PrismaClient();
  try {
    await client.$connect();
    const migrationRoot = join(projectRoot, "prisma", "migrations");
    const migrations = (await readdir(migrationRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    for (const migration of migrations) {
      const sql = await readFile(join(migrationRoot, migration, "migration.sql"), "utf8");
      for (const statement of sql.split(";").map((part) => part.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean)) {
        await client.$executeRawUnsafe(statement);
      }
    }
  } finally { await client.$disconnect(); }
}

try {
  await applyMigrations();
  process.exitCode = await runVitest();
} catch (error) {
  console.error("Could not run email drafting tests against their isolated temporary database.", error);
  process.exitCode = 1;
} finally { await rm(temporaryDirectory, { recursive: true, force: true }); }
