import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import ResumeReviewPage, { ResumeReviewBody } from "@/app/profile/review/[resumeId]/page";
import { resolveLocalUserId } from "./local-user";
import { loadResumeReview } from "./resume-review";

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-resume-upload-")) {
    throw new Error("Run resume-review tests with node scripts/test-resume-upload.mjs.");
  }
  await prisma.$connect();
});

beforeEach(async () => {
  await prisma.user.deleteMany();
  await resolveLocalUserId();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("resume review loading", () => {
  it("loads an owned resume, suggestions, and confirmed profile for the page", async () => {
    const userId = await resolveLocalUserId();
    const resume = await prisma.resumeDocument.create({
      data: {
        userId,
        storageKey: "a".repeat(64) + ".pdf",
        originalFileName: "synthetic-review.pdf",
        mimeType: "application/pdf",
        sizeBytes: 300,
        extractionStatus: "EXTRACTED",
        extractedProfileJson: JSON.stringify({
          summary: "<script>synthetic text</script>",
          skills: [{ name: "TypeScript" }],
        }),
      },
    });
    const profile = await prisma.professionalProfile.create({
      data: { userId, summary: "Existing saved summary", interests: "Existing interest" },
    });
    await prisma.profileSkill.create({
      data: { profileId: profile.id, name: "Existing skill" },
    });

    const loaded = await loadResumeReview(resume.id);
    const markup = renderToStaticMarkup(createElement(ResumeReviewBody, { review: loaded }));
    expect(ResumeReviewPage({ params: Promise.resolve({ resumeId: resume.id }), searchParams: Promise.resolve({}) })).toBeTruthy();

    expect(loaded).toMatchObject({
      resume: { id: resume.id, extractionStatus: "EXTRACTED" },
      suggestions: {
        summary: "<script>synthetic text</script>",
        skills: [{ name: "TypeScript" }],
      },
      profile: {
        summary: "Existing saved summary",
        interests: "Existing interest",
        skills: [{ name: "Existing skill" }],
      },
    });
    expect(markup).toContain("Existing confirmed profile");
    expect(markup).toContain("Existing saved summary");
    expect(markup).toContain("TypeScript");
    expect(markup).toContain("page-wrap review-page");
    expect(markup).toContain('href="/profile"');
    expect(markup).toContain("&lt;script&gt;synthetic text&lt;/script&gt;");
    expect(markup).not.toContain("<script>synthetic text</script>");
    expect(markup).not.toContain(resume.storageKey);
  });

  it("returns an unavailable page for missing, invalid, and foreign resumes", async () => {
    const missing = await loadResumeReview("missing-resume-id");
    const invalid = await loadResumeReview("../private/file.pdf");
    const foreignUser = await prisma.user.create({ data: { id: "synthetic-review-foreign-user" } });
    const foreignResume = await prisma.resumeDocument.create({
      data: {
        userId: foreignUser.id,
        storageKey: "b".repeat(64) + ".pdf",
        originalFileName: "foreign.pdf",
        mimeType: "application/pdf",
        sizeBytes: 10,
        extractionStatus: "EXTRACTED",
      },
    });
    const foreign = await loadResumeReview(foreignResume.id);
    const markup = renderToStaticMarkup(createElement(ResumeReviewBody, { review: foreign }));

    expect(missing).toBeNull();
    expect(invalid).toBeNull();
    expect(foreign).toBeNull();
    expect(markup).toContain("Resume unavailable");
    expect(markup).not.toContain("foreign.pdf");
  });

  it("shows OCR limitations while allowing manual profile entry for a textless resume", async () => {
    const userId = await resolveLocalUserId();
    const resume = await prisma.resumeDocument.create({
      data: {
        userId,
        storageKey: "c".repeat(64) + ".pdf",
        originalFileName: "synthetic-scan.pdf",
        mimeType: "application/pdf",
        sizeBytes: 10,
        extractionStatus: "NO_USABLE_TEXT",
        extractedProfileJson: JSON.stringify({}),
      },
    });

    const markup = renderToStaticMarkup(createElement(ResumeReviewBody, { review: await loadResumeReview(resume.id) }));

    expect(markup).toContain("NO USABLE TEXT");
    expect(markup).toContain("Scanned PDFs and OCR are not supported");
    expect(markup).toContain("Add skill");
    expect(await prisma.professionalProfile.count()).toBe(0);
  });
});
