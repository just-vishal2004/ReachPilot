import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/resumes/[id]/confirm/route";
import { resolveLocalUserId } from "./local-user";
import type { ProfileConfirmation } from "./profile-confirmation-schema";
import { ResumeSuggestionsSchema } from "./resume-schema";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function emptyConfirmation(): ProfileConfirmation {
  return {
    summary: null,
    interests: null,
    skills: [],
    education: [],
    experience: [],
  };
}

async function createResume(options: {
  extractionStatus?: string;
  suggestions?: unknown;
  userId?: string;
}) {
  const userId = options.userId ?? await resolveLocalUserId();
  const suggestions = ResumeSuggestionsSchema.parse(options.suggestions ?? {});
  return prisma.resumeDocument.create({
    data: {
      userId,
      storageKey: Math.random().toString(16).slice(2).padEnd(64, "a") + ".docx",
      originalFileName: "synthetic-profile.docx",
      mimeType: DOCX_MIME,
      sizeBytes: 100,
      extractionStatus: options.extractionStatus ?? "EXTRACTED",
      extractedProfileJson: JSON.stringify(suggestions),
      parserVersion: "mammoth@1.13.0",
      extractedAt: new Date(),
    },
  });
}

async function confirm(resumeId: string, payload: unknown) {
  const request = new Request("http://localhost/api/resumes/" + resumeId + "/confirm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return POST(request, { params: Promise.resolve({ id: resumeId }) });
}

async function responseJson(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-resume-upload-")) {
    throw new Error("Run profile confirmation tests with node scripts/test-resume-upload.mjs.");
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

describe("POST /api/resumes/[id]/confirm", () => {
  it("saves reviewed data, preserves target role, records provenance, and confirmation time", async () => {
    const userId = await resolveLocalUserId();
    const previousResume = await createResume({});
    const currentResume = await createResume({
      suggestions: {
        summary: "A suggested summary.",
        skills: [{ name: "TypeScript" }],
        education: [{ sourceText: "B.Eng, Synthetic University, 2020-2024" }],
        experience: [{ sourceText: "Engineer at Synthetic Labs" }],
      },
    });
    const profile = await prisma.professionalProfile.create({
      data: { userId, targetRole: "Founding Engineer", summary: "Old summary" },
    });
    const oldSkill = await prisma.profileSkill.create({
      data: { profileId: profile.id, sourceResumeId: previousResume.id, name: "Systems", level: "Advanced" },
    });

    const payload: ProfileConfirmation = {
      summary: "Reviewed summary",
      interests: "Robotics",
      skills: [
        { recordId: oldSkill.id, name: "Systems", level: "Expert" },
        { name: "TypeScript", level: null, sourceSuggestion: { name: "TypeScript" } },
        { name: "Writing", level: null },
      ],
      education: [{
        institution: "Synthetic University",
        qualification: "B.Eng",
        fieldOfStudy: "Engineering",
        startYear: 2020,
        endYear: 2024,
        sourceSuggestion: { sourceText: "B.Eng, Synthetic University, 2020-2024" },
      }],
      experience: [{
        organization: "Synthetic Labs",
        role: "Engineer",
        description: null,
        startYear: null,
        endYear: null,
        sourceSuggestion: { sourceText: "Engineer at Synthetic Labs" },
      }],
    };
    const response = await confirm(currentResume.id, payload);
    const body = await responseJson(response);
    const savedProfile = await prisma.professionalProfile.findUniqueOrThrow({
      where: { userId },
      include: { skills: true, education: true, experiences: true },
    });
    const savedResume = await prisma.resumeDocument.findUniqueOrThrow({ where: { id: currentResume.id } });

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "CONFIRMED", profileId: profile.id });
    expect(savedProfile).toMatchObject({
      summary: "Reviewed summary",
      interests: "Robotics",
      targetRole: "Founding Engineer",
    });
    expect(savedProfile.skills).toHaveLength(3);
    expect(savedProfile.skills.find((skill) => skill.id === oldSkill.id)).toMatchObject({
      name: "Systems",
      level: "Expert",
      sourceResumeId: previousResume.id,
    });
    expect(savedProfile.skills.find((skill) => skill.name === "TypeScript")?.sourceResumeId).toBe(currentResume.id);
    expect(savedProfile.skills.find((skill) => skill.name === "Writing")?.sourceResumeId).toBeNull();
    expect(savedProfile.education[0].sourceResumeId).toBe(currentResume.id);
    expect(savedProfile.experiences[0].sourceResumeId).toBe(currentResume.id);
    expect(savedProfile.skills.every((skill) => skill.confirmedAt instanceof Date)).toBe(true);
    expect(savedResume.extractionStatus).toBe("EXTRACTED");
    expect(savedResume.profileConfirmedAt).toBeInstanceOf(Date);
  });

  it("preserves existing rows, applies edits, and removes omitted rows only after confirmation", async () => {
    const userId = await resolveLocalUserId();
    const oldResume = await createResume({});
    const reviewResume = await createResume({});
    const profile = await prisma.professionalProfile.create({
      data: { userId, summary: "Existing summary", interests: "Existing interests", targetRole: "Founder" },
    });
    const skill = await prisma.profileSkill.create({
      data: { profileId: profile.id, sourceResumeId: oldResume.id, name: "Go", level: "Intermediate" },
    });
    const education = await prisma.profileEducation.create({
      data: { profileId: profile.id, institution: "Keep University", qualification: "BSc" },
    });
    const experience = await prisma.profileExperience.create({
      data: {
        profileId: profile.id,
        sourceResumeId: oldResume.id,
        organization: "Old Company",
        role: "Engineer",
        description: "Old details",
      },
    });

    const payload: ProfileConfirmation = {
      summary: "Edited summary",
      interests: "Edited interests",
      skills: [{ recordId: skill.id, name: "Go", level: "Advanced" }],
      education: [],
      experience: [{
        recordId: experience.id,
        organization: "Updated Company",
        role: "Staff Engineer",
        description: "Updated details",
        startYear: 2021,
        endYear: null,
      }],
    };
    const response = await confirm(reviewResume.id, payload);
    const saved = await prisma.professionalProfile.findUniqueOrThrow({
      where: { userId },
      include: { skills: true, education: true, experiences: true },
    });

    expect(response.status).toBe(200);
    expect(saved.summary).toBe("Edited summary");
    expect(saved.interests).toBe("Edited interests");
    expect(saved.targetRole).toBe("Founder");
    expect(saved.skills).toHaveLength(1);
    expect(saved.skills[0]).toMatchObject({ id: skill.id, level: "Advanced", sourceResumeId: oldResume.id });
    expect(saved.education).toEqual([]);
    expect(await prisma.profileEducation.findUnique({ where: { id: education.id } })).toBeNull();
    expect(saved.experiences[0]).toMatchObject({
      id: experience.id,
      organization: "Updated Company",
      role: "Staff Engineer",
      description: "Updated details",
      sourceResumeId: oldResume.id,
    });
  });

  it("rejects invalid payloads, duplicate skills, and client-supplied user IDs", async () => {
    const resume = await createResume({});
    const duplicateSkills = emptyConfirmation();
    duplicateSkills.skills = [
      { name: "TypeScript", level: null },
      { name: " typescript ", level: null },
    ];
    const duplicateResponse = await confirm(resume.id, duplicateSkills);
    const invalidResponse = await confirm(resume.id, {
      ...emptyConfirmation(),
      userId: "someone-else",
      education: [{
        institution: "Synthetic University",
        qualification: null,
        fieldOfStudy: null,
        startYear: 2024,
        endYear: 2020,
      }],
    });

    expect(duplicateResponse.status).toBe(422);
    expect((await responseJson(duplicateResponse)).issues).toBeDefined();
    expect(invalidResponse.status).toBe(422);
    expect(await prisma.professionalProfile.count()).toBe(0);
  });

  it("rejects a foreign user's resume without creating a profile", async () => {
    const foreignUser = await prisma.user.create({ data: { id: "synthetic-foreign-user" } });
    const foreignResume = await createResume({ userId: foreignUser.id });

    const response = await confirm(foreignResume.id, {
      ...emptyConfirmation(),
      summary: "Should not be saved",
    });

    expect(response.status).toBe(404);
    expect(await prisma.professionalProfile.count()).toBe(0);
  });

  it("does not create a blank profile for NO_USABLE_TEXT until the user adds details", async () => {
    const resume = await createResume({ extractionStatus: "NO_USABLE_TEXT" });
    const response = await confirm(resume.id, emptyConfirmation());

    expect(response.status).toBe(422);
    expect(await prisma.professionalProfile.count()).toBe(0);
    expect((await prisma.resumeDocument.findUniqueOrThrow({ where: { id: resume.id } })).profileConfirmedAt).toBeNull();
  });

  it("does not duplicate entries when the same confirmation is repeated", async () => {
    const resume = await createResume({
      suggestions: {
        skills: [{ name: "TypeScript" }],
        education: [{ sourceText: "Synthetic University, B.Eng" }],
        experience: [{ sourceText: "Engineer at Synthetic Labs" }],
      },
    });
    const payload: ProfileConfirmation = {
      summary: "Reviewed",
      interests: null,
      skills: [{ name: "TypeScript", level: null, sourceSuggestion: { name: "TypeScript" } }],
      education: [{
        institution: "Synthetic University",
        qualification: "B.Eng",
        fieldOfStudy: null,
        startYear: null,
        endYear: null,
        sourceSuggestion: { sourceText: "Synthetic University, B.Eng" },
      }],
      experience: [{
        organization: "Synthetic Labs",
        role: "Engineer",
        description: null,
        startYear: null,
        endYear: null,
        sourceSuggestion: { sourceText: "Engineer at Synthetic Labs" },
      }],
    };

    expect((await confirm(resume.id, payload)).status).toBe(200);
    expect((await confirm(resume.id, payload)).status).toBe(200);
    expect(await prisma.profileSkill.count()).toBe(1);
    expect(await prisma.profileEducation.count()).toBe(1);
    expect(await prisma.profileExperience.count()).toBe(1);
  });

  it("rejects a forged resume suggestion reference", async () => {
    const resume = await createResume({ suggestions: { skills: [{ name: "TypeScript" }] } });
    const payload = emptyConfirmation();
    payload.skills = [{ name: "Invented", level: null, sourceSuggestion: { name: "Invented" } }];

    const response = await confirm(resume.id, payload);

    expect(response.status).toBe(422);
    expect(await prisma.professionalProfile.count()).toBe(0);
  });

  it("rolls back every profile write when a child insert fails", async () => {
    const resume = await createResume({});
    await prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_profile_skill_insert BEFORE INSERT ON \"ProfileSkill\" BEGIN SELECT RAISE(ABORT, 'synthetic insert failure'); END",
    );
    const payload = emptyConfirmation();
    payload.summary = "Must roll back";
    payload.skills = [{ name: "Synthetic Skill", level: null }];

    let response: Response;
    try {
      response = await confirm(resume.id, payload);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fail_profile_skill_insert");
    }

    expect(response!.status).toBe(500);
    expect(await prisma.professionalProfile.count()).toBe(0);
    expect(await prisma.profileSkill.count()).toBe(0);
    expect((await prisma.resumeDocument.findUniqueOrThrow({ where: { id: resume.id } })).profileConfirmedAt).toBeNull();
  });
});
