import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryDirectory = await mkdtemp(join(tmpdir(), "reachpilot-fact-history-"));
const testDatabaseUrl = `file:${join(temporaryDirectory, "facts.db")}`;
const testEnvironment = {
  ...process.env,
  DATABASE_URL: testDatabaseUrl,
  NODE_ENV: "test",
};

function runVitest() {
  return new Promise((resolveRun, rejectRun) => {
    const vitestCommand = join(projectRoot, "node_modules", ".bin", "vitest");
    const child = spawn(
      vitestCommand,
      [
        "run",
        "src/modules/directory/facts.test.ts",
        "--maxWorkers=1",
      ],
      {
        cwd: projectRoot,
        env: testEnvironment,
        stdio: "inherit",
      },
    );

    child.once("error", rejectRun);
    child.once("exit", (code) => resolveRun(code ?? 1));
  });
}

async function applyMigrationsToTemporaryDatabase() {
  process.env.DATABASE_URL = testDatabaseUrl;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();

  try {
    await prisma.$connect();
    const migrationsDirectory = join(projectRoot, "prisma", "migrations");
    const migrationEntries = await readdir(migrationsDirectory, { withFileTypes: true });
    const migrationDirectories = migrationEntries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const migrationDirectory of migrationDirectories) {
      const migrationSql = await readFile(
        join(migrationsDirectory, migrationDirectory, "migration.sql"),
        "utf8",
      );
      const statements = migrationSql
        .split(";")
        .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
        .filter(Boolean);

      for (const statement of statements) {
        await prisma.$executeRawUnsafe(statement);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

try {
  await applyMigrationsToTemporaryDatabase();
  process.exitCode = await runVitest();
} catch (error) {
  console.error("Could not run fact-history tests against the temporary database.", error);
  process.exitCode = 1;
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
