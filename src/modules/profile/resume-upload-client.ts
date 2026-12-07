import {
  MAX_RESUME_UPLOAD_BYTES,
  ResumeUploadErrorResponseSchema,
  ResumeUploadResponseSchema,
  type ResumeUploadResponse,
} from "./resume-upload-contract";

const PDF_MIME = "application/pdf";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class ResumeClientUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResumeClientUploadError";
  }
}

export function validateResumeSelection(file: Pick<File, "name" | "type" | "size">): string | null {
  if (file.size <= 0) return "This file is empty. Choose a PDF or DOCX resume with content.";
  if (file.size > MAX_RESUME_UPLOAD_BYTES) return "This file is over the 5 MiB limit. Choose a smaller resume.";
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (extension === ".pdf" && file.type.toLowerCase() === PDF_MIME) return null;
  if (extension === ".docx" && file.type.toLowerCase() === DOCX_MIME) return null;
  return "Only matching PDF or DOCX files are supported. Check the file extension and format.";
}

function parseBody(value: string): unknown {
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

function uploadErrorMessage(status: number, body: unknown) {
  const parsed = ResumeUploadErrorResponseSchema.safeParse(body);
  if (status === 413) return "This file is over the 5 MiB limit. Choose a smaller resume.";
  if (status === 415) return "The file contents do not match a supported PDF or DOCX format.";
  if (status === 422) return parsed.success ? parsed.data.error : "The document could not be read. Try another PDF or DOCX file.";
  if (status === 400) return parsed.success ? parsed.data.error : "The upload could not be read. Choose the file again and retry.";
  return parsed.success ? parsed.data.error : "The resume could not be saved. Please retry the upload.";
}

export type UploadResumeCallbacks = {
  onProgress?: (percent: number | null) => void;
  onParsing?: () => void;
  navigate: (path: string) => void;
  createRequest?: () => XMLHttpRequest;
};

/** Upload with real browser-reported request progress; parsing remains indeterminate. */
export function uploadResumeAndNavigate(file: File, callbacks: UploadResumeCallbacks): Promise<ResumeUploadResponse> {
  const selectionError = validateResumeSelection(file);
  if (selectionError) return Promise.reject(new ResumeClientUploadError(selectionError));

  return new Promise((resolve, reject) => {
    const request = callbacks.createRequest?.() ?? new XMLHttpRequest();
    const form = new FormData();
    form.append("resume", file, file.name);
    let settled = false;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      reject(new ResumeClientUploadError(message));
    };

    request.open("POST", "/api/resumes");
    request.setRequestHeader("Accept", "application/json");
    request.upload.addEventListener("progress", (event) => {
      if (!event.lengthComputable || event.total <= 0) callbacks.onProgress?.(null);
      else callbacks.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    });
    request.upload.addEventListener("load", () => {
      callbacks.onProgress?.(100);
      callbacks.onParsing?.();
    });
    request.addEventListener("error", () => fail("The connection failed before the resume could be processed. Check your connection and retry."));
    request.addEventListener("abort", () => fail("The upload was interrupted. You can retry with the selected file."));
    request.addEventListener("load", () => {
      if (settled) return;
      const body = parseBody(request.responseText);
      if (request.status !== 201) {
        fail(uploadErrorMessage(request.status, body));
        return;
      }
      const result = ResumeUploadResponseSchema.safeParse(body);
      if (!result.success) {
        fail("The server returned an invalid upload response. Check your profile before retrying.");
        return;
      }
      settled = true;
      callbacks.navigate(`/profile/review/${encodeURIComponent(result.data.id)}`);
      resolve(result.data);
    });
    request.send(form);
  });
}
