import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/resumes/route";
import { makeSyntheticDocx, makeSyntheticPdf } from "./resume-test-fixtures";
import { MAX_RESUME_BYTES } from "./resume-upload";
import * as resumeStorage from "./resume-storage";

const localResumeDirectory = process.env.REACHPILOT_PRIVATE_RESUME_DIR;

function createUploadRequest(files: Array<{
  field?: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}>, options: { fields?: Record<string, string>; signal?: AbortSignal } = {}) {
  const formData = new FormData();
  for (const field of Object.entries(options.fields ?? {})) {
    formData.append(field[0], field[1]);
  }
  for (const file of files) {
    formData.append(
      file.field ?? "resume",
      new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
      file.name,
    );
  }
  return new Request("http://localhost/api/resumes", {
    method: "POST",
    body: formData,
    signal: options.signal,
  });
}

async function responseJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

async function expectNoConfirmedProfileData() {
  expect(await prisma.professionalProfile.count()).toBe(0);
  expect(await prisma.profileSkill.count()).toBe(0);
  expect(await prisma.profileEducation.count()).toBe(0);
  expect(await prisma.profileExperience.count()).toBe(0);
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-resume-upload-") || !localResumeDirectory) {
    throw new Error("Run the resume upload suite with node scripts/test-resume-upload.mjs.");
  }
  await prisma.$connect();
});

beforeEach(async () => {
  await prisma.resumeDocument.deleteMany();
  await rm(localResumeDirectory!, { recursive: true, force: true });
});

afterAll(async () => {
  await prisma.$disconnect();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/resumes", () => {
  it("accepts and persists a valid PDF without changing confirmed profile tables", async () => {
    const bytes = makeSyntheticPdf("Synthetic PDF Resume");
    const response = await POST(createUploadRequest([{
      name: "../Synthetic Resume.pdf",
      mimeType: "application/pdf",
      bytes,
    }]));
    const body = await responseJson(response);
    expect(response.status, JSON.stringify(body)).toBe(201);
    const resume = await prisma.resumeDocument.findFirstOrThrow();
    const storedBytes = await readFile(join(localResumeDirectory!, resume.storageKey));

    expect(body).toMatchObject({ id: resume.id, status: "EXTRACTED", suggestions: {} });
    expect(JSON.stringify(body)).not.toContain(localResumeDirectory);
    expect(body).not.toHaveProperty("storageKey");
    expect(resume).toMatchObject({
      userId: "reachpilot-local-user",
      originalFileName: "Synthetic Resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: bytes.byteLength,
      extractionStatus: "EXTRACTED",
      parserVersion: "pdf-parse@2.4.5",
    });
    expect(resume.storageKey).toMatch(/^[a-f0-9]{64}\.pdf$/);
    expect(storedBytes).toEqual(bytes);
    expectNoConfirmedProfileData();
  });

  it("accepts and persists a valid DOCX and its validated suggestions", async () => {
    const bytes = makeSyntheticDocx("SUMMARY\nSynthetic product engineer\nSKILLS\nTypeScript, SQLite");
    const response = await POST(createUploadRequest([{
      name: "synthetic.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes,
    }]));
    const body = await responseJson(response);
    const resume = await prisma.resumeDocument.findFirstOrThrow();

    expect(response.status).toBe(201);
    expect(body).toMatchObject({
      id: resume.id,
      status: "EXTRACTED",
      suggestions: {
        summary: "Synthetic product engineer",
        skills: [{ name: "TypeScript" }, { name: "SQLite" }],
      },
    });
    expect(resume).toMatchObject({
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extractionStatus: "EXTRACTED",
      parserVersion: "mammoth@1.13.0",
    });
    expect(JSON.parse(resume.extractedProfileJson ?? "null")).toEqual(body.suggestions);
    expectNoConfirmedProfileData();
  });

  it("rejects missing files and unexpected fields", async () => {
    expect((await POST(createUploadRequest([]))).status).toBe(400);
    expect((await POST(createUploadRequest([], { fields: { userId: "another-user" } }))).status).toBe(400);
    expect(await prisma.resumeDocument.count()).toBe(0);
  });

  it("rejects multiple files", async () => {
    const response = await POST(createUploadRequest([
      { name: "one.pdf", mimeType: "application/pdf", bytes: makeSyntheticPdf("One") },
      { name: "two.pdf", mimeType: "application/pdf", bytes: makeSyntheticPdf("Two") },
    ]));

    expect(response.status).toBe(400);
    expect(await prisma.resumeDocument.count()).toBe(0);
    expect(await readdir(localResumeDirectory!).catch(() => [])).toEqual([]);
  });

  it("rejects a file larger than 5 MiB while streaming", async () => {
    const response = await POST(createUploadRequest([{
      name: "large.pdf",
      mimeType: "application/pdf",
      bytes: Buffer.alloc(MAX_RESUME_BYTES + 1, 0x61),
    }]));

    expect(response.status).toBe(413);
    expect(await prisma.resumeDocument.count()).toBe(0);
    expect(await readdir(localResumeDirectory!).catch(() => [])).toEqual([]);
  });

  it("rejects unsupported extensions and MIME types", async () => {
    const response = await POST(createUploadRequest([{
      name: "synthetic.txt",
      mimeType: "text/plain",
      bytes: Buffer.from("synthetic plain text"),
    }]));

    expect(response.status).toBe(415);
    expect(await prisma.resumeDocument.count()).toBe(0);
  });

  it("rejects malformed files and a PDF signature mismatch", async () => {
    const malformed = await POST(createUploadRequest([{
      name: "malformed.pdf",
      mimeType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4 but not a valid PDF"),
    }]));
    const mismatched = await POST(createUploadRequest([{
      name: "actually-docx.pdf",
      mimeType: "application/pdf",
      bytes: makeSyntheticDocx("Not a PDF"),
    }]));

    expect(malformed.status).toBe(422);
    expect(mismatched.status).toBe(415);
    expect(await prisma.resumeDocument.count()).toBe(0);
    expect(await readdir(localResumeDirectory!).catch(() => [])).toEqual([]);
  });

  it("preserves a valid textless PDF and explains the OCR limitation", async () => {
    const response = await POST(createUploadRequest([{
      name: "synthetic-scan.pdf",
      mimeType: "application/pdf",
      bytes: makeSyntheticPdf(""),
    }]));
    const body = await responseJson(response);
    const resume = await prisma.resumeDocument.findFirstOrThrow();

    expect(response.status).toBe(201);
    expect(body).toMatchObject({
      id: resume.id,
      status: "NO_USABLE_TEXT",
      suggestions: {},
      message: expect.stringContaining("OCR"),
    });
    expect(await readFile(join(localResumeDirectory!, resume.storageKey))).toEqual(
      makeSyntheticPdf(""),
    );
    expectNoConfirmedProfileData();
  });

  it("removes the private file when database persistence fails", async () => {
    const deleteFile = vi.spyOn(resumeStorage, "deleteResumeFile");
    const createRecord = vi.spyOn(prisma.resumeDocument, "create").mockRejectedValueOnce(new Error("synthetic database failure"));

    const response = await POST(createUploadRequest([{
      name: "synthetic.pdf",
      mimeType: "application/pdf",
      bytes: makeSyntheticPdf("Persistence cleanup test"),
    }]));
    const body = await responseJson(response);

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Resume could not be saved." });
    expect(deleteFile).toHaveBeenCalledOnce();
    expect(createRecord).toHaveBeenCalledOnce();
    expect(await readdir(localResumeDirectory!).catch(() => [])).toEqual([]);
    expect(await prisma.resumeDocument.count()).toBe(0);
    expectNoConfirmedProfileData();
  });

  it("reports failed cleanup without returning a path", async () => {
    vi.spyOn(resumeStorage, "deleteResumeFile").mockRejectedValueOnce(new Error("synthetic cleanup failure"));
    vi.spyOn(prisma.resumeDocument, "create").mockRejectedValueOnce(new Error("synthetic database failure"));

    const response = await POST(createUploadRequest([{
      name: "synthetic.pdf",
      mimeType: "application/pdf",
      bytes: makeSyntheticPdf("Cleanup failure test"),
    }]));
    const body = await responseJson(response);

    expect(response.status).toBe(500);
    expect(body).toEqual({
      error: "Resume could not be saved and temporary cleanup did not complete.",
    });
    expect(JSON.stringify(body)).not.toContain(localResumeDirectory);
    expectNoConfirmedProfileData();
  });

  it("rejects a request whose client has already disconnected", async () => {
    const controller = new AbortController();
    controller.abort();
    const response = await POST(createUploadRequest([{
      name: "synthetic.pdf",
      mimeType: "application/pdf",
      bytes: makeSyntheticPdf("Disconnected"),
    }], { signal: controller.signal }));

    expect(response.status).toBe(400);
    expect(await prisma.resumeDocument.count()).toBe(0);
  });
});
