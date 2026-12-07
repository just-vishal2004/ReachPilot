import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectory = await mkdtemp(join(tmpdir(), "reachpilot-profile-onboarding-"));
const testDatabaseUrl = `file:${join(temporaryDirectory, "profile-onboarding.db")}`;
const testEnvironment = { ...process.env, DATABASE_URL: testDatabaseUrl, NODE_ENV: "test" };

function runVitest() {
  return new Promise((resolveRun, rejectRun) => {
    const vitestCommand = join(projectRoot, "node_modules", ".bin", "vitest");
    const child = spawn(vitestCommand, [
      "run",
      "src/modules/profile/profile-page.test.tsx",
      "src/modules/profile/resume-upload-client.test.ts",
      "--maxWorkers=1",
    ], { cwd: projectRoot, env: testEnvironment, stdio: "inherit" });
    child.once("error", rejectRun);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

async function applyMigrations() {
  process.env.DATABASE_URL = testDatabaseUrl;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const migrationRoot = join(projectRoot, "prisma", "migrations");
    const migrations = (await readdir(migrationRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const migration of migrations) {
      const sql = await readFile(join(migrationRoot, migration, "migration.sql"), "utf8");
      const statements = sql.split(";").map((statement) => statement.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
      for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    }
  } finally {
    await prisma.$disconnect();
  }
}

try {
  await applyMigrations();
  process.exitCode = await runVitest();
} catch (error) {
  console.error("Could not run profile onboarding tests against their isolated temporary database.", error);
  process.exitCode = 1;
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
