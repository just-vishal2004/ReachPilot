"use client";

import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { MAX_RESUME_UPLOAD_BYTES } from "@/modules/profile/resume-upload-contract";
import { uploadResumeAndNavigate, validateResumeSelection } from "@/modules/profile/resume-upload-client";
import { useRouter } from "next/navigation";

type UploadPhase = "idle" | "uploading" | "parsing";

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function ResumeUploadForm() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<UploadPhase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function chooseFile(candidate: File | null) {
    if (!candidate) return;
    setFile(candidate);
    setProgress(null);
    setError(validateResumeSelection(candidate));
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    chooseFile(event.currentTarget.files?.[0] ?? null);
    event.currentTarget.value = "";
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (phase !== "idle") return;
    if (event.dataTransfer.files.length > 1) {
      setFile(null);
      setError("Choose one resume file at a time.");
      return;
    }
    chooseFile(event.dataTransfer.files[0] ?? null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || phase !== "idle") return;
    const validationError = validateResumeSelection(file);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setPhase("uploading");
    setProgress(null);
    try {
      await uploadResumeAndNavigate(file, {
        onProgress: setProgress,
        onParsing: () => setPhase("parsing"),
        navigate: (path) => router.push(path),
      });
    } catch (caught) {
      setPhase("idle");
      setProgress(null);
      setError(caught instanceof Error ? caught.message : "The upload failed. Choose the file again and retry.");
    }
  }

  const isBusy = phase !== "idle";
  const canUpload = Boolean(file && !validateResumeSelection(file) && !isBusy);

  return (
    <form className="resume-upload-form" onSubmit={submit} aria-labelledby="resume-upload-heading">
      <div className="upload-heading-row">
        <div><p className="eyebrow">Private profile setup</p><h2 id="resume-upload-heading">Start with your resume</h2></div>
        <span className="private-tag"><span aria-hidden="true">◈</span> Private storage</span>
      </div>
      <p className="upload-intro">ReachPilot extracts text on this server to prepare suggestions for your review. No external AI service is used, and nothing becomes part of your profile until you confirm it.</p>

      <label
        className={`upload-dropzone${dragging ? " upload-dropzone-active" : ""}${isBusy ? " upload-dropzone-busy" : ""}`}
        htmlFor="resume-file"
        onDragOver={(event) => { event.preventDefault(); if (!isBusy) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          id="resume-file"
          className="upload-file-input"
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={onFileChange}
          disabled={isBusy}
          aria-describedby="resume-file-help"
        />
        <span className="upload-icon" aria-hidden="true">↑</span>
        <span className="dropzone-title">Drop your resume here</span>
        <span className="dropzone-caption">or choose a file from your device</span>
        <span className="format-tags"><span>PDF</span><span>DOCX</span><span>Up to 5 MiB</span></span>
      </label>
      <p id="resume-file-help" className="upload-footnote">Text-based PDF and DOCX files only. Scanned PDFs and OCR are not supported yet.</p>

      {file && (
        <div className={`selected-file${error ? " selected-file-error" : ""}`} aria-live="polite">
          <span className="file-type-icon" aria-hidden="true">{file.name.toLowerCase().endsWith(".pdf") ? "PDF" : "DOC"}</span>
          <span className="selected-file-copy"><strong>{file.name}</strong><span>{formatSize(file.size)}</span></span>
          {error ? <span className="file-error-label">Check file</span> : <span className="file-ready-label">Ready to upload</span>}
        </div>
      )}

      {isBusy && (
        <div className="upload-progress" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <div>
            {phase === "uploading" ? <><strong>Uploading resume…</strong><span>{progress === null ? "Sending file securely" : `${progress}% of the request sent`}</span></> : <><strong>Upload complete · extracting text</strong><span>Parsing runs locally on this server. Please keep this page open.</span></>}
          </div>
          {phase === "uploading" && progress !== null && <span className="progress-value">{progress}%</span>}
        </div>
      )}
      {error && <p className="upload-error" role="alert">{error}</p>}

      <div className="upload-actions">
        <button className="button-primary" type="submit" disabled={!canUpload}>
          {phase === "parsing" ? "Extracting text…" : phase === "uploading" ? "Uploading…" : error && file && !validateResumeSelection(file) ? "Retry upload" : "Upload and review"}
          {!isBusy && <span aria-hidden="true">↗</span>}
        </button>
        <span className="upload-limit-note">Maximum file size {MAX_RESUME_UPLOAD_BYTES / (1024 * 1024)} MiB</span>
      </div>
    </form>
  );
}
