import "server-only";

import Busboy from "busboy";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { prisma } from "@/lib/prisma";
import { extractResumeText, ResumeParserError, type ResumeFileFormat } from "./resume-parser";
import { resolveLocalUserId } from "./local-user";
import {
  deleteResumeFile,
  isSafeResumeStorageKey,
  storeResumeFile,
  type ResumeFileExtension,
} from "./resume-storage";
import { MAX_RESUME_UPLOAD_BYTES } from "./resume-upload-contract";

export const MAX_RESUME_BYTES = MAX_RESUME_UPLOAD_BYTES;
const MAX_MULTIPART_OVERHEAD_BYTES = 16 * 1024;
const MAX_REQUEST_BYTES = MAX_RESUME_BYTES + MAX_MULTIPART_OVERHEAD_BYTES;
const FILE_FIELD_NAME = "resume";
const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type UploadErrorStatus = 400 | 413 | 415 | 422;

export class ResumeUploadError extends Error {
  constructor(readonly status: UploadErrorStatus, message: string) {
    super(message);
    this.name = "ResumeUploadError";
  }
}

class ResumePersistenceError extends Error {
  constructor(readonly cleanupFailed = false) {
    super(cleanupFailed
      ? "Resume could not be saved and temporary cleanup did not complete."
      : "Resume could not be saved.");
    this.name = "ResumePersistenceError";
  }
}

type MultipartFile = {
  bytes: Buffer;
  fileName: string;
  mimeType: string;
};

type ParsedFilePart = {
  fieldName: string;
  fileName: string;
  mimeType: string;
  bytes: Buffer;
};

function badMultipart(message = "Send exactly one resume file in the 'resume' field.") {
  return new ResumeUploadError(400, message);
}

function parseMultipartFile(request: Request): Promise<MultipartFile> {
  if (request.signal.aborted) {
    return Promise.reject(badMultipart("The upload was interrupted."));
  }
  if (!request.body) {
    return Promise.reject(badMultipart());
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader) && Number(contentLengthHeader) > MAX_REQUEST_BYTES) {
    return Promise.reject(new ResumeUploadError(413, "Resume exceeds the 5 MiB file limit."));
  }

  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({
      headers: { "content-type": request.headers.get("content-type") ?? undefined },
      limits: {
        fileSize: MAX_RESUME_BYTES,
        files: 1,
        fields: 0,
        // Busboy emits partsLimit when the configured count is reached, so allow one
        // extra part to detect and reject it while keeping the stream tightly bounded.
        parts: 2,
        fieldNameSize: 32,
        fieldSize: 0,
        headerPairs: 100,
      },
    });
  } catch {
    return Promise.reject(badMultipart("The request must use valid multipart form data."));
  }

  const nodeRequest = Readable.fromWeb(
    request.body as import("node:stream/web").ReadableStream<Uint8Array>,
  );
  let failure: ResumeUploadError | undefined;
  let fileCount = 0;
  let uploadedFile: ParsedFilePart | undefined;
  let totalBytes = 0;

  const fail = (error: ResumeUploadError) => {
    failure ??= error;
  };

  parser.on("file", (fieldName, fileStream, info) => {
    fileCount += 1;
    if (fileCount > 1) {
      fail(badMultipart("Only one resume file is allowed."));
      fileStream.resume();
      return;
    }
    if (fieldName !== FILE_FIELD_NAME || !info.filename) {
      fail(badMultipart());
      fileStream.resume();
      return;
    }

    const chunks: Buffer[] = [];
    let receivedBytes = 0;
    fileStream.on("limit", () => {
      fail(new ResumeUploadError(413, "Resume exceeds the 5 MiB file limit."));
    });
    fileStream.on("data", (chunk: Buffer | Uint8Array) => {
      const bytes = Buffer.from(chunk);
      receivedBytes += bytes.byteLength;
      chunks.push(bytes);
    });
    fileStream.on("error", () => {
      fail(badMultipart("The upload stream could not be read."));
    });
    fileStream.on("end", () => {
      if (fileStream.truncated) {
        fail(new ResumeUploadError(413, "Resume exceeds the 5 MiB file limit."));
        return;
      }
      uploadedFile = {
        fieldName,
        fileName: info.filename,
        mimeType: info.mimeType,
        bytes: Buffer.concat(chunks, receivedBytes),
      };
    });
  });

  parser.on("field", () => fail(badMultipart("Unexpected form fields are not allowed.")));
  parser.on("fieldsLimit", () => fail(badMultipart("Unexpected form fields are not allowed.")));
  parser.on("filesLimit", () => fail(badMultipart("Only one resume file is allowed.")));
  parser.on("partsLimit", () => fail(badMultipart("Only one resume file and no extra fields are allowed.")));

  const bodyLimiter = new Transform({
    transform(chunk: Buffer | string, _encoding, callback) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_REQUEST_BYTES) {
        callback(new ResumeUploadError(413, "Multipart request is too large."));
        return;
      }
      callback(null, bytes);
    },
  });

  const onAbort = () => nodeRequest.destroy(new Error("Client disconnected."));
  request.signal.addEventListener("abort", onAbort, { once: true });

  return pipeline(nodeRequest, bodyLimiter, parser)
    .then(() => {
      if (failure) throw failure;
      if (fileCount !== 1 || !uploadedFile) throw badMultipart();
      if (uploadedFile.bytes.byteLength === 0) {
        throw new ResumeUploadError(422, "The uploaded resume file is empty or malformed.");
      }
      return {
        bytes: uploadedFile.bytes,
        fileName: uploadedFile.fileName,
        mimeType: uploadedFile.mimeType,
      };
    })
    .catch((error: unknown) => {
      if (failure) throw failure;
      if (error instanceof ResumeUploadError) throw error;
      if (request.signal.aborted) throw badMultipart("The upload was interrupted.");
      throw badMultipart("The multipart upload could not be read.");
    })
    .finally(() => request.signal.removeEventListener("abort", onAbort));
}

function sanitizeDisplayFileName(fileName: string): string {
  const baseName = fileName.replaceAll("\\", "/").split("/").at(-1) ?? "";
  const sanitized = baseName
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 255);
  return sanitized || "resume";
}

function identifyFileFormat(fileName: string, mimeType: string): {
  extension: ResumeFileExtension;
  format: ResumeFileFormat;
} {
  const suffix = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  if (suffix === ".pdf" && mimeType.toLowerCase() === "application/pdf") {
    return { extension: ".pdf", format: "pdf" };
  }
  if (suffix === ".docx" && mimeType.toLowerCase() === DOCX_MIME_TYPE) {
    return { extension: ".docx", format: "docx" };
  }
  throw new ResumeUploadError(415, "Only matching PDF or DOCX files are supported.");
}

function hasExpectedSignature(bytes: Buffer, format: ResumeFileFormat) {
  if (format === "pdf") return bytes.subarray(0, 5).equals(Buffer.from("%PDF-", "ascii"));
  return bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

function parserVersion(format: ResumeFileFormat) {
  return format === "pdf" ? "pdf-parse@2.4.5" : "mammoth@1.13.0";
}

export async function createResumeUpload(request: Request) {
  const uploaded = await parseMultipartFile(request);
  const displayFileName = sanitizeDisplayFileName(uploaded.fileName);
  const { extension, format } = identifyFileFormat(displayFileName, uploaded.mimeType);

  if (!hasExpectedSignature(uploaded.bytes, format)) {
    throw new ResumeUploadError(415, "File contents do not match the declared PDF or DOCX format.");
  }

  let extraction;
  try {
    extraction = await extractResumeText(uploaded.bytes, format);
  } catch (error) {
    if (error instanceof ResumeParserError) {
      throw new ResumeUploadError(422, error.message);
    }
    throw new ResumeUploadError(422, "The resume could not be parsed.");
  }

  const userId = await resolveLocalUserId();
  const storageKey = await storeResumeFile(uploaded.bytes, extension);
  if (!isSafeResumeStorageKey(storageKey)) {
    await deleteResumeFile(storageKey).catch(() => undefined);
    throw new Error("Private storage returned an invalid key.");
  }

  try {
    const resume = await prisma.resumeDocument.create({
      data: {
        userId,
        storageKey,
        originalFileName: displayFileName,
        mimeType: uploaded.mimeType.toLowerCase(),
        sizeBytes: uploaded.bytes.byteLength,
        extractionStatus: extraction.status,
        extractedProfileJson: JSON.stringify(extraction.suggestions),
        parserVersion: parserVersion(format),
        extractedAt: new Date(),
      },
      select: { id: true, extractionStatus: true, extractedProfileJson: true },
    });

    return {
      id: resume.id,
      status: resume.extractionStatus,
      suggestions: extraction.suggestions,
      message: extraction.status === "NO_USABLE_TEXT"
        ? "No selectable text was found. Scanned PDFs and OCR are not supported yet."
        : undefined,
    };
  } catch {
    try {
      await deleteResumeFile(storageKey);
    } catch {
      throw new ResumePersistenceError(true);
    }
    throw new ResumePersistenceError();
  }
}

export function isResumePersistenceError(error: unknown): error is ResumePersistenceError {
  return error instanceof ResumePersistenceError;
}
