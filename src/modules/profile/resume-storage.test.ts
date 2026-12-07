import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deleteResumeFile, storeResumeFile } from "./resume-storage";

const temporaryDirectories: string[] = [];

async function createTemporaryStorage() {
  const directory = await mkdtemp(join(tmpdir(), "reachpilot-resume-storage-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true }),
  ));
  vi.restoreAllMocks();
});

describe("private resume storage", () => {
  it("uses unique opaque keys, private directory permissions, and private file permissions", async () => {
    const directory = await createTemporaryStorage();
    const contents = Buffer.from("synthetic private resume bytes");
    const firstKey = await storeResumeFile(contents, ".pdf", directory);
    const secondKey = await storeResumeFile(contents, ".docx", directory);

    expect(firstKey).toMatch(/^[a-f0-9]{64}\.pdf$/);
    expect(secondKey).toMatch(/^[a-f0-9]{64}\.docx$/);
    expect(firstKey).not.toBe(secondKey);
    expect(await readFile(join(directory, firstKey))).toEqual(contents);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, firstKey))).mode & 0o777).toBe(0o600);
  });

  it("deletes a stored file and safely treats a second deletion as already missing", async () => {
    const directory = await createTemporaryStorage();
    const storageKey = await storeResumeFile(Buffer.from("synthetic file"), ".pdf", directory);

    await expect(deleteResumeFile(storageKey, directory)).resolves.toBe(true);
    await expect(deleteResumeFile(storageKey, directory)).resolves.toBe(false);
  });

  it("rejects path traversal keys before touching the filesystem", async () => {
    const directory = await createTemporaryStorage();
    await expect(deleteResumeFile("../../outside.pdf", directory)).rejects.toThrow("Invalid resume storage key");
  });

  it("refuses storage directories inside public", async () => {
    const publicResumeDirectory = resolve(process.cwd(), "public", "private-resume-test");
    await expect(
      storeResumeFile(Buffer.from("synthetic"), ".pdf", publicResumeDirectory),
    ).rejects.toThrow("outside the public directory");
  });

  it("rejects unsupported extensions and empty files", async () => {
    const directory = await createTemporaryStorage();
    await expect(storeResumeFile(Buffer.from("synthetic"), ".txt" as ".pdf", directory))
      .rejects.toThrow("Unsupported resume file extension");
    await expect(storeResumeFile(Buffer.alloc(0), ".pdf", directory))
      .rejects.toThrow("Cannot store an empty resume file");
  });
});
