import "server-only";

import { randomBytes } from "node:crypto";
import { chmod, mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export type ResumeFileExtension = ".pdf" | ".docx";

const STORAGE_KEY_PATTERN = /^[a-f0-9]{64}\.(?:pdf|docx)$/;

export function isSafeResumeStorageKey(storageKey: string) {
  return STORAGE_KEY_PATTERN.test(storageKey);
}

export function getPrivateResumeDirectory() {
  return process.env.REACHPILOT_PRIVATE_RESUME_DIR ?? join(process.cwd(), "data", "private", "resumes");
}

function isPathInside(parentPath: string, childPath: string) {
  const pathFromParent = relative(parentPath, childPath);
  return pathFromParent !== "" && pathFromParent !== ".." &&
    !pathFromParent.startsWith(`..${sep}`) && !isAbsolute(pathFromParent);
}

async function ensurePrivateDirectory(directory: string): Promise<string> {
  const requestedDirectory = resolve(directory);
  const publicDirectory = resolve(process.cwd(), "public");
  if (requestedDirectory === publicDirectory || isPathInside(publicDirectory, requestedDirectory)) {
    throw new Error("Resume storage must be outside the public directory.");
  }

  await mkdir(requestedDirectory, { recursive: true, mode: 0o700 });
  const actualDirectory = await realpath(requestedDirectory);
  if (actualDirectory === publicDirectory || isPathInside(publicDirectory, actualDirectory)) {
    throw new Error("Resume storage must be outside the public directory.");
  }
  await chmod(actualDirectory, 0o700);
  return actualDirectory;
}

function getContainedPath(directory: string, storageKey: string): string {
  if (!isSafeResumeStorageKey(storageKey)) {
    throw new Error("Invalid resume storage key.");
  }

  const filePath = resolve(directory, storageKey);
  if (!isPathInside(directory, filePath)) {
    throw new Error("Resume storage key resolves outside the private directory.");
  }
  return filePath;
}

/** Store bytes under an opaque, random name without using the upload's filename. */
export async function storeResumeFile(
  contents: Uint8Array,
  extension: ResumeFileExtension,
  privateDirectory = getPrivateResumeDirectory(),
): Promise<string> {
  if (extension !== ".pdf" && extension !== ".docx") {
    throw new Error("Unsupported resume file extension.");
  }
  if (contents.byteLength === 0) {
    throw new Error("Cannot store an empty resume file.");
  }

  const directory = await ensurePrivateDirectory(privateDirectory);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const storageKey = `${randomBytes(32).toString("hex")}${extension}`;
    const filePath = getContainedPath(directory, storageKey);
    try {
      await writeFile(filePath, contents, { flag: "wx", mode: 0o600 });
      await chmod(filePath, 0o600);
      return storageKey;
    } catch (error) {
      if (isNodeError(error) && error.code === "EEXIST") {
        continue;
      }
      // writeFile may have created a partial file before reporting a disk error.
      await unlink(filePath).catch(() => undefined);
      throw new Error("Could not store the resume in private storage.");
    }
  }

  throw new Error("Could not allocate a unique resume storage key.");
}

/** Delete a stored resume. A missing file is already considered deleted. */
export async function deleteResumeFile(
  storageKey: string,
  privateDirectory = getPrivateResumeDirectory(),
): Promise<boolean> {
  const directory = await ensurePrivateDirectory(privateDirectory);
  const filePath = getContainedPath(directory, storageKey);
  try {
    await unlink(filePath);
    return true;
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return false;
    }
    throw new Error("Could not delete the resume from private storage.");
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
