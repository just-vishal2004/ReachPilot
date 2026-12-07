"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ProfileConfirmationSchema,
  type ProfileConfirmation,
} from "@/modules/profile/profile-confirmation-schema";
import type {
  ResumeEducationSuggestion,
  ResumeExperienceSuggestion,
  ResumeSkillSuggestion,
  ResumeSuggestions,
} from "@/modules/profile/resume-schema";

type ExistingProfile = {
  id: string;
  summary: string | null;
  targetRole: string | null;
  interests: string | null;
  skills: Array<{ id: string; name: string; level: string | null }>;
  education: Array<{
    id: string;
    institution: string;
    qualification: string | null;
    fieldOfStudy: string | null;
    startYear: number | null;
    endYear: number | null;
  }>;
  experiences: Array<{
    id: string;
    organization: string;
    role: string;
    description: string | null;
    startYear: number | null;
    endYear: number | null;
  }>;
};

type SkillDraft = {
  key: string;
  recordId?: string;
  sourceSuggestion?: ResumeSkillSuggestion;
  name: string;
  level: string;
};

type EducationDraft = {
  key: string;
  recordId?: string;
  sourceSuggestion?: ResumeEducationSuggestion;
  institution: string;
  qualification: string;
  fieldOfStudy: string;
  startYear: string;
  endYear: string;
};

type ExperienceDraft = {
  key: string;
  recordId?: string;
  sourceSuggestion?: ResumeExperienceSuggestion;
  organization: string;
  role: string;
  description: string;
  startYear: string;
  endYear: string;
};

type ValidationIssue = { path: string[]; message: string };

function createClientKey() {
  return crypto.randomUUID();
}

function yearText(year: number | null) {
  return year === null ? "" : String(year);
}

function issueLines(issues: ValidationIssue[]) {
  return issues.map((issue) => {
    const fieldPath = issue.path.filter((part) => !/^\d+$/.test(part)).join(" ");
    return fieldPath ? fieldPath + ": " + issue.message : issue.message;
  });
}

export default function ReviewForm({
  resumeId,
  suggestions,
  existingProfile,
}: {
  resumeId: string;
  suggestions: ResumeSuggestions;
  existingProfile: ExistingProfile | null;
}) {
  const [summary, setSummary] = useState(existingProfile?.summary ?? "");
  const [interests, setInterests] = useState(existingProfile?.interests ?? "");
  const [skills, setSkills] = useState<SkillDraft[]>(() =>
    (existingProfile?.skills ?? []).map((skill) => ({
      key: "existing-skill-" + skill.id,
      recordId: skill.id,
      name: skill.name,
      level: skill.level ?? "",
    })),
  );
  const [education, setEducation] = useState<EducationDraft[]>(() =>
    (existingProfile?.education ?? []).map((item) => ({
      key: "existing-education-" + item.id,
      recordId: item.id,
      institution: item.institution,
      qualification: item.qualification ?? "",
      fieldOfStudy: item.fieldOfStudy ?? "",
      startYear: yearText(item.startYear),
      endYear: yearText(item.endYear),
    })),
  );
  const [experience, setExperience] = useState<ExperienceDraft[]>(() =>
    (existingProfile?.experiences ?? []).map((item) => ({
      key: "existing-experience-" + item.id,
      recordId: item.id,
      organization: item.organization,
      role: item.role,
      description: item.description ?? "",
      startYear: yearText(item.startYear),
      endYear: yearText(item.endYear),
    })),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function addSkillSuggestion(suggestion: ResumeSkillSuggestion) {
    if (skills.some((skill) => skill.name.trim().toLowerCase() === suggestion.name.trim().toLowerCase())) {
      setErrors(["That skill is already in your profile. Edit the existing entry if needed."]);
      return;
    }
    setSkills((current) => [...current, {
      key: createClientKey(),
      sourceSuggestion: suggestion,
      name: suggestion.name,
      level: suggestion.level ?? "",
    }]);
    setErrors([]);
  }

  function addEducationSuggestion(suggestion: ResumeEducationSuggestion) {
    setEducation((current) => [...current, {
      key: createClientKey(),
      sourceSuggestion: suggestion,
      institution: suggestion.institution ?? "",
      qualification: suggestion.qualification ?? "",
      fieldOfStudy: suggestion.fieldOfStudy ?? "",
      startYear: yearText(suggestion.startYear ?? null),
      endYear: yearText(suggestion.endYear ?? null),
    }]);
    setErrors([]);
  }

  function addExperienceSuggestion(suggestion: ResumeExperienceSuggestion) {
    setExperience((current) => [...current, {
      key: createClientKey(),
      sourceSuggestion: suggestion,
      organization: suggestion.organization ?? "",
      role: suggestion.role ?? "",
      description: suggestion.description ?? suggestion.sourceText ?? "",
      startYear: yearText(suggestion.startYear ?? null),
      endYear: yearText(suggestion.endYear ?? null),
    }]);
    setErrors([]);
  }

  function parseYear(value: string): number | null | string {
    if (!value.trim()) return null;
    return /^\d{4}$/.test(value.trim()) ? Number(value) : value;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors([]);
    setSaved(false);

    const candidate: unknown = {
      summary: summary.trim() || null,
      interests: interests.trim() || null,
      skills: skills.map((skill) => ({
        ...(skill.recordId ? { recordId: skill.recordId } : {}),
        ...(skill.sourceSuggestion ? { sourceSuggestion: skill.sourceSuggestion } : {}),
        name: skill.name,
        level: skill.level.trim() || null,
      })),
      education: education.map((item) => ({
        ...(item.recordId ? { recordId: item.recordId } : {}),
        ...(item.sourceSuggestion ? { sourceSuggestion: item.sourceSuggestion } : {}),
        institution: item.institution,
        qualification: item.qualification.trim() || null,
        fieldOfStudy: item.fieldOfStudy.trim() || null,
        startYear: parseYear(item.startYear),
        endYear: parseYear(item.endYear),
      })),
      experience: experience.map((item) => ({
        ...(item.recordId ? { recordId: item.recordId } : {}),
        ...(item.sourceSuggestion ? { sourceSuggestion: item.sourceSuggestion } : {}),
        organization: item.organization,
        role: item.role,
        description: item.description.trim() || null,
        startYear: parseYear(item.startYear),
        endYear: parseYear(item.endYear),
      })),
    };

    const validation = ProfileConfirmationSchema.safeParse(candidate);
    if (!validation.success) {
      setErrors(issueLines(validation.error.issues.map((issue) => ({
        path: issue.path.map(String),
        message: issue.message,
      }))));
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch("/api/resumes/" + encodeURIComponent(resumeId) + "/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(validation.data satisfies ProfileConfirmation),
      });
      const result = await response.json() as {
        error?: string;
        issues?: ValidationIssue[];
        status?: string;
      };
      if (!response.ok) {
        setErrors(result.issues ? issueLines(result.issues) : [result.error ?? "Profile could not be saved."]);
        return;
      }
      if (result.status !== "CONFIRMED") {
        setErrors(["The server did not confirm the profile save. Please try again."]);
        return;
      }
      setSaved(true);
    } catch {
      setErrors(["Could not reach the server. Your profile has not been confirmed."]);
    } finally {
      setIsSaving(false);
    }
  }

  const suggestionsExist = Boolean(
    suggestions.summary || suggestions.interests || suggestions.skills?.length ||
    suggestions.education?.length || suggestions.experience?.length,
  );

  return (
    <div className="space-y-8">
      <section aria-labelledby="suggestions-heading" className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-slate-900">
        <h2 id="suggestions-heading" className="text-xl font-semibold">Resume suggestions</h2>
        <p className="mt-1 text-sm">These are unconfirmed suggestions from the uploaded file. Add or use only the details you want.</p>
        {!suggestionsExist && <p className="mt-3 text-sm">No structured suggestions were extracted. You can still enter profile details below.</p>}

        {suggestions.summary && (
          <div className="mt-4 rounded-lg bg-white p-4">
            <h3 className="font-medium">Suggested summary</h3>
            <p className="mt-1 whitespace-pre-wrap">{suggestions.summary}</p>
            <button type="button" className="mt-3 rounded-md border px-3 py-2 text-sm" onClick={() => setSummary(suggestions.summary ?? "")}>
              Use this summary
            </button>
          </div>
        )}
        {suggestions.interests && (
          <div className="mt-4 rounded-lg bg-white p-4">
            <h3 className="font-medium">Suggested interests</h3>
            <p className="mt-1 whitespace-pre-wrap">{suggestions.interests}</p>
            <button type="button" className="mt-3 rounded-md border px-3 py-2 text-sm" onClick={() => setInterests(suggestions.interests ?? "")}>
              Use these interests
            </button>
          </div>
        )}
        {Boolean(suggestions.skills?.length) && (
          <div className="mt-4 rounded-lg bg-white p-4">
            <h3 className="font-medium">Suggested skills</h3>
            <ul className="mt-2 space-y-2">
              {suggestions.skills?.map((suggestion, index) => (
                <li key={suggestion.name + index} className="flex items-center justify-between gap-3">
                  <span>{suggestion.name}{suggestion.level ? " · " + suggestion.level : ""}</span>
                  <button type="button" className="rounded-md border px-3 py-1 text-sm" onClick={() => addSkillSuggestion(suggestion)}>
                    Add skill
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {Boolean(suggestions.education?.length) && (
          <div className="mt-4 rounded-lg bg-white p-4">
            <h3 className="font-medium">Suggested education</h3>
            <ul className="mt-2 space-y-3">
              {suggestions.education?.map((suggestion, index) => (
                <li key={"education-suggestion-" + index} className="flex items-start justify-between gap-3">
                  <span className="whitespace-pre-wrap">{suggestion.sourceText ?? [suggestion.qualification, suggestion.institution].filter(Boolean).join(" · ")}</span>
                  <button type="button" className="rounded-md border px-3 py-1 text-sm" onClick={() => addEducationSuggestion(suggestion)}>
                    Add education
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {Boolean(suggestions.experience?.length) && (
          <div className="mt-4 rounded-lg bg-white p-4">
            <h3 className="font-medium">Suggested experience</h3>
            <ul className="mt-2 space-y-3">
              {suggestions.experience?.map((suggestion, index) => (
                <li key={"experience-suggestion-" + index} className="flex items-start justify-between gap-3">
                  <span className="whitespace-pre-wrap">{suggestion.sourceText ?? [suggestion.role, suggestion.organization].filter(Boolean).join(" · ")}</span>
                  <button type="button" className="rounded-md border px-3 py-1 text-sm" onClick={() => addExperienceSuggestion(suggestion)}>
                    Add experience
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <form onSubmit={submit} className="space-y-8">
        <section className="rounded-xl border bg-white p-5 text-slate-900">
          <h2 className="text-xl font-semibold">Confirmed profile</h2>
          <p className="mt-1 text-sm text-slate-600">These are currently saved details. Changes take effect only after you confirm below.</p>
          {existingProfile?.targetRole && <p className="mt-3 text-sm">Target role (kept as saved): {existingProfile.targetRole}</p>}
          <label className="mt-5 block font-medium" htmlFor="summary">Summary</label>
          <textarea id="summary" maxLength={3000} rows={4} className="mt-2 w-full rounded-md border p-3" value={summary} onChange={(event) => setSummary(event.target.value)} />
          <label className="mt-5 block font-medium" htmlFor="interests">Interests</label>
          <textarea id="interests" maxLength={1200} rows={3} className="mt-2 w-full rounded-md border p-3" value={interests} onChange={(event) => setInterests(event.target.value)} />
        </section>

        <section className="space-y-4" aria-labelledby="skills-heading">
          <div className="flex items-center justify-between gap-3">
            <div><h2 id="skills-heading" className="text-xl font-semibold">Skills</h2><p className="text-sm text-slate-600">Existing, selected suggestions, and new entries.</p></div>
            <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => setSkills((current) => [...current, { key: createClientKey(), name: "", level: "" }])}>Add skill</button>
          </div>
          {skills.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-slate-600">No skills added.</p>}
          {skills.map((skill) => (
            <fieldset key={skill.key} className="rounded-xl border bg-white p-4 text-slate-900">
              <legend className="px-1 text-sm font-medium">{skill.recordId ? "Existing confirmed skill" : skill.sourceSuggestion ? "Suggestion from this resume" : "Manually added skill"}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">Skill name<input className="mt-1 block w-full rounded-md border p-2" value={skill.name} onChange={(event) => setSkills((rows) => rows.map((row) => row.key === skill.key ? { ...row, name: event.target.value } : row))} /></label>
                <label className="block text-sm">Level (optional)<input className="mt-1 block w-full rounded-md border p-2" value={skill.level} onChange={(event) => setSkills((rows) => rows.map((row) => row.key === skill.key ? { ...row, level: event.target.value } : row))} /></label>
              </div>
              <button type="button" className="mt-3 text-sm text-red-700 underline" onClick={() => setSkills((rows) => rows.filter((row) => row.key !== skill.key))}>Remove skill</button>
            </fieldset>
          ))}
        </section>

        <section className="space-y-4" aria-labelledby="education-heading">
          <div className="flex items-center justify-between gap-3">
            <div><h2 id="education-heading" className="text-xl font-semibold">Education</h2><p className="text-sm text-slate-600">Add a suggestion, keep existing entries, or enter details manually.</p></div>
            <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => setEducation((current) => [...current, { key: createClientKey(), institution: "", qualification: "", fieldOfStudy: "", startYear: "", endYear: "" }])}>Add education</button>
          </div>
          {education.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-slate-600">No education entries added.</p>}
          {education.map((item) => (
            <fieldset key={item.key} className="rounded-xl border bg-white p-4 text-slate-900">
              <legend className="px-1 text-sm font-medium">{item.recordId ? "Existing confirmed education" : item.sourceSuggestion ? "Suggestion from this resume" : "Manually added education"}</legend>
              {item.sourceSuggestion?.sourceText && <p className="mb-3 whitespace-pre-wrap rounded bg-amber-50 p-3 text-sm">Resume text: {item.sourceSuggestion.sourceText}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">Institution<input className="mt-1 block w-full rounded-md border p-2" value={item.institution} onChange={(event) => setEducation((rows) => rows.map((row) => row.key === item.key ? { ...row, institution: event.target.value } : row))} /></label>
                <label className="block text-sm">Qualification<input className="mt-1 block w-full rounded-md border p-2" value={item.qualification} onChange={(event) => setEducation((rows) => rows.map((row) => row.key === item.key ? { ...row, qualification: event.target.value } : row))} /></label>
                <label className="block text-sm">Field of study<input className="mt-1 block w-full rounded-md border p-2" value={item.fieldOfStudy} onChange={(event) => setEducation((rows) => rows.map((row) => row.key === item.key ? { ...row, fieldOfStudy: event.target.value } : row))} /></label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-sm">Start year<input inputMode="numeric" className="mt-1 block w-full rounded-md border p-2" value={item.startYear} onChange={(event) => setEducation((rows) => rows.map((row) => row.key === item.key ? { ...row, startYear: event.target.value } : row))} /></label>
                  <label className="block text-sm">End year<input inputMode="numeric" className="mt-1 block w-full rounded-md border p-2" value={item.endYear} onChange={(event) => setEducation((rows) => rows.map((row) => row.key === item.key ? { ...row, endYear: event.target.value } : row))} /></label>
                </div>
              </div>
              <button type="button" className="mt-3 text-sm text-red-700 underline" onClick={() => setEducation((rows) => rows.filter((row) => row.key !== item.key))}>Remove education</button>
            </fieldset>
          ))}
        </section>

        <section className="space-y-4" aria-labelledby="experience-heading">
          <div className="flex items-center justify-between gap-3">
            <div><h2 id="experience-heading" className="text-xl font-semibold">Experience</h2><p className="text-sm text-slate-600">Existing entries stay saved unless removed here.</p></div>
            <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => setExperience((current) => [...current, { key: createClientKey(), organization: "", role: "", description: "", startYear: "", endYear: "" }])}>Add experience</button>
          </div>
          {experience.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-slate-600">No experience entries added.</p>}
          {experience.map((item) => (
            <fieldset key={item.key} className="rounded-xl border bg-white p-4 text-slate-900">
              <legend className="px-1 text-sm font-medium">{item.recordId ? "Existing confirmed experience" : item.sourceSuggestion ? "Suggestion from this resume" : "Manually added experience"}</legend>
              {item.sourceSuggestion?.sourceText && <p className="mb-3 whitespace-pre-wrap rounded bg-amber-50 p-3 text-sm">Resume text: {item.sourceSuggestion.sourceText}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">Organization<input className="mt-1 block w-full rounded-md border p-2" value={item.organization} onChange={(event) => setExperience((rows) => rows.map((row) => row.key === item.key ? { ...row, organization: event.target.value } : row))} /></label>
                <label className="block text-sm">Role<input className="mt-1 block w-full rounded-md border p-2" value={item.role} onChange={(event) => setExperience((rows) => rows.map((row) => row.key === item.key ? { ...row, role: event.target.value } : row))} /></label>
                <label className="block text-sm sm:col-span-2">Description<textarea rows={3} maxLength={2000} className="mt-1 block w-full rounded-md border p-2" value={item.description} onChange={(event) => setExperience((rows) => rows.map((row) => row.key === item.key ? { ...row, description: event.target.value } : row))} /></label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-sm">Start year<input inputMode="numeric" className="mt-1 block w-full rounded-md border p-2" value={item.startYear} onChange={(event) => setExperience((rows) => rows.map((row) => row.key === item.key ? { ...row, startYear: event.target.value } : row))} /></label>
                  <label className="block text-sm">End year<input inputMode="numeric" className="mt-1 block w-full rounded-md border p-2" value={item.endYear} onChange={(event) => setExperience((rows) => rows.map((row) => row.key === item.key ? { ...row, endYear: event.target.value } : row))} /></label>
                </div>
              </div>
              <button type="button" className="mt-3 text-sm text-red-700 underline" onClick={() => setExperience((rows) => rows.filter((row) => row.key !== item.key))}>Remove experience</button>
            </fieldset>
          ))}
        </section>

        {errors.length > 0 && (
          <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">
            <p className="font-medium">Please review these fields:</p>
            <ul className="mt-2 list-disc pl-5">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
          </div>
        )}
        {saved && <div role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-green-900"><p>Your profile was saved and confirmed.</p><Link href="/profile" className="mt-2 inline-block font-medium underline">View your confirmed profile</Link></div>}

        <div className="flex flex-wrap items-center gap-3 border-t pt-5">
          <button type="submit" disabled={isSaving} className="rounded-md bg-slate-900 px-5 py-3 font-medium text-white disabled:opacity-60">
            {isSaving ? "Saving…" : "Confirm and save profile"}
          </button>
          <Link href="/" className="rounded-md border px-5 py-3">Cancel</Link>
          <p className="basis-full text-sm text-slate-600">Nothing is saved until you choose “Confirm and save profile”.</p>
        </div>
      </form>
    </div>
  );
}
