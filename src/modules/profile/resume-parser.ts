import "server-only";

import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { ResumeSuggestionsSchema, type ResumeSuggestions } from "./resume-schema";

export type ResumeFileFormat = "pdf" | "docx";

export type ResumeTextExtraction =
  | { status: "EXTRACTED"; text: string; suggestions: ResumeSuggestions }
  | { status: "NO_USABLE_TEXT"; text: ""; suggestions: ResumeSuggestions };

export type ResumeParserErrorCode = "UNSUPPORTED_FORMAT" | "INVALID_DOCUMENT" | "EXTRACTION_FAILED";

export class ResumeParserError extends Error {
  constructor(readonly code: ResumeParserErrorCode) {
    super(parserErrorMessage(code));
    this.name = "ResumeParserError";
  }
}

function parserErrorMessage(code: ResumeParserErrorCode) {
  switch (code) {
    case "UNSUPPORTED_FORMAT":
      return "Only PDF and DOCX resumes are supported.";
    case "INVALID_DOCUMENT":
      return "The resume could not be read. Check that the file is a valid, unencrypted PDF or DOCX.";
    case "EXTRACTION_FAILED":
      return "Text extraction failed. Try another PDF or DOCX file.";
  }
}

/** Normalize parser output without rendering markup or logging document contents. */
export function normalizeResumeText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n")
    .map((line) => line.replace(/[\t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function makeResult(rawText: string): ResumeTextExtraction {
  const text = normalizeResumeText(rawText);
  if (!/[\p{L}\p{N}]/u.test(text)) {
    return { status: "NO_USABLE_TEXT", text: "", suggestions: {} };
  }

  return { status: "EXTRACTED", text, suggestions: extractSectionSuggestions(text) };
}

const sections = {
  summary: new Set(["summary", "professional summary", "profile", "objective", "career objective"]),
  interests: new Set(["interests", "personal interests", "areas of interest"]),
  skills: new Set(["skills", "technical skills", "core skills", "key skills", "competencies"]),
  education: new Set(["education", "education and qualifications", "academic background"]),
  experience: new Set([
    "experience",
    "work experience",
    "professional experience",
    "employment history",
    "work history",
  ]),
} as const;

type ResumeSection = keyof typeof sections;

function identifySection(line: string): ResumeSection | undefined {
  const normalized = line
    .trim()
    .replace(/[:：]+$/, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

  return (Object.keys(sections) as ResumeSection[]).find((section) => sections[section].has(normalized));
}

function extractSectionSuggestions(text: string): ResumeSuggestions {
  const collected: Record<ResumeSection, string[]> = {
    summary: [],
    interests: [],
    skills: [],
    education: [],
    experience: [],
  };
  let activeSection: ResumeSection | undefined;

  for (const line of text.split("\n")) {
    const section = identifySection(line);
    if (section) {
      activeSection = section;
    } else if (activeSection && line.trim()) {
      collected[activeSection].push(line.trim());
    }
  }

  const suggestions: Record<string, unknown> = {};
  const summary = collected.summary.join("\n").trim();
  const interests = collected.interests.join("\n").trim();
  if (summary.length > 0 && summary.length <= 3_000) suggestions.summary = summary;
  if (interests.length > 0 && interests.length <= 1_200) suggestions.interests = interests;

  const skills = collected.skills
    .flatMap((line) => line.split(/[,;]/))
    .map((skill) => skill.replace(/^[\s•*\-–]+/, "").trim())
    .filter((skill) => skill.length > 0 && skill.length <= 100)
    .slice(0, 50)
    .map((name) => ({ name }));
  if (skills.length > 0) suggestions.skills = skills;

  for (const section of ["education", "experience"] as const) {
    const sourceText = collected[section].join("\n").trim();
    if (sourceText.length > 0 && sourceText.length <= 5_000) {
      // Keep the original section text intact instead of guessing its structured fields.
      suggestions[section] = [{ sourceText }];
    }
  }

  return ResumeSuggestionsSchema.parse(suggestions);
}

async function extractPdfText(buffer: Uint8Array): Promise<string> {
  let parser: PDFParse | undefined;

  try {
    parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    // result.text includes a generated page-count footer; page.text contains document text only.
    return result.pages.map((page) => page.text).join("\n");
  } catch {
    throw new ResumeParserError("INVALID_DOCUMENT");
  } finally {
    if (parser) {
      try {
        await parser.destroy();
      } catch {
        // Cleanup errors must not expose parser internals or document contents.
      }
    }
  }
}

async function extractDocxText(buffer: Uint8Array): Promise<string> {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(buffer) });
    return result.value;
  } catch {
    throw new ResumeParserError("INVALID_DOCUMENT");
  }
}

/** Extract text locally from an already size-limited PDF or DOCX byte buffer. */
export async function extractResumeText(
  buffer: Uint8Array,
  format: ResumeFileFormat,
): Promise<ResumeTextExtraction> {
  if (buffer.byteLength === 0) {
    throw new ResumeParserError("INVALID_DOCUMENT");
  }

  let rawText: string;
  switch (format) {
    case "pdf":
      rawText = await extractPdfText(buffer);
      break;
    case "docx":
      rawText = await extractDocxText(buffer);
      break;
    default:
      throw new ResumeParserError("UNSUPPORTED_FORMAT");
  }

  return makeResult(rawText);
}
