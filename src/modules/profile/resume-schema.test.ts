import { describe, expect, it } from "vitest";

import { ResumeSuggestionsSchema } from "./resume-schema";

describe("resume suggestion validation", () => {
  it("allows all suggestions to be absent", () => {
    expect(ResumeSuggestionsSchema.parse({})).toEqual({});
  });

  it("accepts bounded optional profile suggestions", () => {
    expect(ResumeSuggestionsSchema.parse({
      summary: "An unconfirmed summary",
      interests: "Robotics and education",
      skills: [{ name: "TypeScript" }],
      education: [{ institution: "Synthetic University", startYear: 2020, endYear: 2024 }],
      experience: [{ organization: "Synthetic Labs", role: "Engineer", startYear: 2024 }],
    })).toMatchObject({
      summary: "An unconfirmed summary",
      education: [{ institution: "Synthetic University", startYear: 2020, endYear: 2024 }],
    });
  });

  it("rejects reversed or out-of-range years", () => {
    expect(ResumeSuggestionsSchema.safeParse({
      education: [{ institution: "Synthetic University", startYear: 2024, endYear: 2020 }],
    }).success).toBe(false);
    expect(ResumeSuggestionsSchema.safeParse({
      experience: [{ role: "Engineer", startYear: 1899 }],
    }).success).toBe(false);
  });

  it("enforces string lengths, item counts, and nonempty list entries", () => {
    expect(ResumeSuggestionsSchema.safeParse({ summary: "x".repeat(3_001) }).success).toBe(false);
    expect(ResumeSuggestionsSchema.safeParse({ skills: Array.from({ length: 51 }, (_, index) => ({ name: `Skill ${index}` })) }).success).toBe(false);
    expect(ResumeSuggestionsSchema.safeParse({ education: [{}] }).success).toBe(false);
  });
});
