import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { POST } from "@/app/api/resumes/[id]/reviewed/route";
import { ProfileOverview } from "@/app/profile/profile-overview";
import { prisma } from "@/lib/prisma";
import { resolveLocalUserId } from "./local-user";
import { loadProfilePage } from "./profile-page";

async function createResume(userId: string, options: { reviewedAt?: Date; profileConfirmedAt?: Date; fileName?: string } = {}) {
  return prisma.resumeDocument.create({
    data: {
      userId,
      storageKey: `${crypto.randomUUID().replaceAll("-", "")}.pdf`,
      originalFileName: options.fileName ?? "synthetic-resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: 256,
      extractionStatus: "EXTRACTED",
      extractedProfileJson: JSON.stringify({ summary: "must not appear on overview" }),
      reviewedAt: options.reviewedAt,
      profileConfirmedAt: options.profileConfirmedAt,
    },
  });
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-profile-onboarding-")) {
    throw new Error("Run profile onboarding tests with npm run test:profile-onboarding.");
  }
  await prisma.$connect();
});

beforeEach(async () => {
  await prisma.user.deleteMany();
  await resolveLocalUserId();
});

afterAll(async () => prisma.$disconnect());

describe("profile overview", () => {
  it("shows the no-resume state and upload path", async () => {
    const data = await loadProfilePage();
    const markup = renderToStaticMarkup(<ProfileOverview data={data} />);
    expect(data.state).toBe("NO_RESUME");
    expect(markup).toContain("No resume uploaded");
    expect(markup).toContain("Start with your resume");
    expect(markup).toContain("Up to 5 MiB");
  });

  it("shows an owned pending resume without exposing extracted suggestions or storage keys", async () => {
    const userId = await resolveLocalUserId();
    const resume = await createResume(userId, { fileName: "pending-synthetic.pdf" });
    const data = await loadProfilePage();
    const markup = renderToStaticMarkup(<ProfileOverview data={data} />);
    expect(data.state).toBe("AWAITING_REVIEW");
    expect(markup).toContain("pending-synthetic.pdf");
    expect(markup).toContain(`/profile/review/${resume.id}`);
    expect(markup).not.toContain("must not appear on overview");
    expect(markup).not.toContain(resume.storageKey);
  });

  it("displays only persisted confirmed profile fields", async () => {
    const userId = await resolveLocalUserId();
    const confirmedAt = new Date("2026-12-06T10:00:00.000Z");
    const resume = await createResume(userId, { profileConfirmedAt: confirmedAt });
    const profile = await prisma.professionalProfile.create({
      data: { userId, summary: "Confirmed synthetic summary", interests: "Climate software" },
    });
    await prisma.profileSkill.create({ data: { profileId: profile.id, name: "TypeScript", level: "Advanced" } });
    await prisma.profileEducation.create({ data: { profileId: profile.id, institution: "Synthetic Institute", qualification: "BEng", fieldOfStudy: "Computing", startYear: 2020, endYear: 2024 } });
    await prisma.profileExperience.create({ data: { profileId: profile.id, organization: "Synthetic Works", role: "Engineer", description: "Built tools", startYear: 2024 } });
    const data = await loadProfilePage();
    const markup = renderToStaticMarkup(<ProfileOverview data={data} />);
    expect(data.state).toBe("CONFIRMED");
    expect(markup).toContain("Confirmed synthetic summary");
    expect(markup).toContain("TypeScript");
    expect(markup).toContain("Synthetic Institute");
    expect(markup).toContain("Synthetic Works");
    expect(markup).not.toContain("must not appear on overview");
    expect(markup).not.toContain(resume.storageKey);
  });
});

describe("POST /api/resumes/[id]/reviewed", () => {
  it("marks an owned resume reviewed without confirming or saving profile data", async () => {
    const userId = await resolveLocalUserId();
    const resume = await createResume(userId);
    const response = await POST(new Request("http://localhost/api/resumes/x/reviewed", { method: "POST" }), {
      params: Promise.resolve({ id: resume.id }),
    });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ resumeId: resume.id, status: "REVIEWED_UNCONFIRMED" });
    expect(await prisma.professionalProfile.count()).toBe(0);
    const updated = await prisma.resumeDocument.findUniqueOrThrow({ where: { id: resume.id } });
    expect(updated.reviewedAt).toBeInstanceOf(Date);
    expect(updated.profileConfirmedAt).toBeNull();
    expect((await loadProfilePage()).state).toBe("REVIEWED_UNCONFIRMED");
  });

  it("does not reveal or update a resume owned by another local user", async () => {
    const otherUser = await prisma.user.create({ data: { id: "synthetic-other-profile-user" } });
    const foreignResume = await createResume(otherUser.id);
    const response = await POST(new Request("http://localhost/api/resumes/x/reviewed", { method: "POST" }), {
      params: Promise.resolve({ id: foreignResume.id }),
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Resume not found." });
    expect((await prisma.resumeDocument.findUniqueOrThrow({ where: { id: foreignResume.id } })).reviewedAt).toBeNull();
  });

  it("returns not found for an invalid or unavailable resume", async () => {
    const response = await POST(new Request("http://localhost/api/resumes/x/reviewed", { method: "POST" }), {
      params: Promise.resolve({ id: "../storage-key" }),
    });
    expect(response.status).toBe(404);
  });
});
