import { describe, expect, it, vi } from "vitest";
import { MAX_RESUME_UPLOAD_BYTES } from "./resume-upload-contract";
import { ResumeClientUploadError, uploadResumeAndNavigate, validateResumeSelection } from "./resume-upload-client";

const PDF_MIME = "application/pdf";

function pdfFile() {
  return new File(["synthetic PDF"], "synthetic-resume.pdf", { type: PDF_MIME });
}

class FakeRequest extends EventTarget {
  upload = new EventTarget();
  status = 0;
  responseText = "";
  sentBody: FormData | null = null;

  open() {}
  setRequestHeader() {}
  send(body: FormData) { this.sentBody = body; }

  succeed(body: unknown, status = 201) {
    const progress = new Event("progress");
    Object.defineProperties(progress, { lengthComputable: { value: true }, total: { value: 200 }, loaded: { value: 100 } });
    this.upload.dispatchEvent(progress);
    this.upload.dispatchEvent(new Event("load"));
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.dispatchEvent(new Event("load"));
  }

  fail(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.dispatchEvent(new Event("load"));
  }
}

function successBody(id = "synthetic-resume-id") {
  return { id, status: "EXTRACTED", suggestions: { skills: [{ name: "TypeScript" }] } };
}

describe("resume upload client", () => {
  it("accepts only matching PDF/DOCX extension and MIME with a size inside the server limit", () => {
    expect(validateResumeSelection(pdfFile())).toBeNull();
    expect(validateResumeSelection(new File(["docx"], "resume.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }))).toBeNull();
    expect(validateResumeSelection(new File(["x"], "resume.pdf", { type: "text/plain" }))).toMatch(/matching PDF or DOCX/);
    const largeFile = pdfFile();
    Object.defineProperty(largeFile, "size", { value: MAX_RESUME_UPLOAD_BYTES + 1 });
    expect(validateResumeSelection(largeFile)).toMatch(/5 MiB/);
  });

  it("validates a successful upload response and navigates to the existing review route", async () => {
    const request = new FakeRequest();
    const navigate = vi.fn();
    const onProgress = vi.fn();
    const onParsing = vi.fn();
    const promise = uploadResumeAndNavigate(pdfFile(), { createRequest: () => request as unknown as XMLHttpRequest, navigate, onProgress, onParsing });
    expect(request.sentBody?.get("resume")).toBeInstanceOf(File);
    request.succeed(successBody());
    const result = await promise;
    expect(result.id).toBe("synthetic-resume-id");
    expect(navigate).toHaveBeenCalledWith("/profile/review/synthetic-resume-id");
    expect(onProgress).toHaveBeenCalledWith(50);
    expect(onProgress).toHaveBeenCalledWith(100);
    expect(onParsing).toHaveBeenCalledOnce();
  });

  it("takes a textless document to review with its OCR limitation message intact", async () => {
    const request = new FakeRequest();
    const navigate = vi.fn();
    const promise = uploadResumeAndNavigate(pdfFile(), { createRequest: () => request as unknown as XMLHttpRequest, navigate });
    request.succeed({ id: "textless-id", status: "NO_USABLE_TEXT", suggestions: {}, message: "No usable text was found. Scanned PDF OCR is not supported." });
    const result = await promise;
    expect(result.status).toBe("NO_USABLE_TEXT");
    expect(navigate).toHaveBeenCalledWith("/profile/review/textless-id");
  });

  it("rejects invalid local selections before sending a request", async () => {
    const requestFactory = vi.fn();
    const invalid = new File(["x"], "resume.txt", { type: "text/plain" });
    await expect(uploadResumeAndNavigate(invalid, { createRequest: () => { requestFactory(); return new FakeRequest() as unknown as XMLHttpRequest; }, navigate: vi.fn() })).rejects.toThrow("Only matching PDF or DOCX");
    expect(requestFactory).not.toHaveBeenCalled();
  });

  it.each([
    [400, "Choose exactly one resume file."],
    [413, "This file is over the 5 MiB limit."],
    [415, "The file contents do not match"],
    [422, "This PDF is malformed."],
  ])("shows a useful server validation error for HTTP %i and supports retry", async (status, message) => {
    const failedRequest = new FakeRequest();
    const successfulRequest = new FakeRequest();
    const requests = [failedRequest, successfulRequest];
    const createRequest = vi.fn<() => XMLHttpRequest>(() => requests.shift()! as unknown as XMLHttpRequest);
    const callbacks = { createRequest, navigate: vi.fn() };
    const first = uploadResumeAndNavigate(pdfFile(), callbacks);
    failedRequest.fail(status, { error: message });
    await expect(first).rejects.toBeInstanceOf(ResumeClientUploadError);
    await expect(first).rejects.toThrow(message);
    const second = uploadResumeAndNavigate(pdfFile(), callbacks);
    successfulRequest.succeed(successBody());
    await expect(second).resolves.toMatchObject({ status: "EXTRACTED" });
    expect(createRequest).toHaveBeenCalledTimes(2);
  });

  it("reports a malformed success response instead of navigating", async () => {
    const request = new FakeRequest();
    const navigate = vi.fn();
    const promise = uploadResumeAndNavigate(pdfFile(), { createRequest: () => request as unknown as XMLHttpRequest, navigate });
    request.succeed({ id: "bad", status: "unexpected", suggestions: { password: "secret" } });
    await expect(promise).rejects.toThrow("invalid upload response");
    expect(navigate).not.toHaveBeenCalled();
  });
});
