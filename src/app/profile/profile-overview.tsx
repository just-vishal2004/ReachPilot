import Link from "next/link";
import { ResumeUploadForm } from "@/app/components/resume-upload-form";
import { loadProfilePage } from "@/modules/profile/profile-page";

type ProfilePageData = Awaited<ReturnType<typeof loadProfilePage>>;

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatYear(start: number | null, end: number | null) {
  if (start && end) return `${start} — ${end}`;
  if (start) return `${start} — present`;
  if (end) return String(end);
  return null;
}

const STATE_LABELS = {
  NO_RESUME: "No resume uploaded",
  AWAITING_REVIEW: "Awaiting your review",
  REVIEWED_UNCONFIRMED: "Reviewed · not confirmed",
  CONFIRMED: "Confirmed · ready for matching",
} as const;

export function ProfileOverview({ data }: { data: ProfilePageData }) {
  const newerResume = data.latestResume && !data.latestResume.profileConfirmedAt;

  return (
    <main className="page-wrap profile-page">
      <header className="profile-page-hero">
        <p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> Professional profile</p>
        <h1>Make your experience<br /><em>easy to understand.</em></h1>
        <p className="hero-description">Your profile is private. ReachPilot uses only the details you review and explicitly confirm for founder matching.</p>
      </header>

      <section className={`profile-state-banner state-${data.state.toLowerCase()}`} aria-labelledby="profile-state-heading">
        <div className="profile-state-indicator" aria-hidden="true">{data.state === "CONFIRMED" ? "✓" : data.state === "REVIEWED_UNCONFIRMED" ? "◐" : "○"}</div>
        <div><p className="eyebrow">Profile status</p><h2 id="profile-state-heading">{STATE_LABELS[data.state]}</h2>
          <p>{data.state === "CONFIRMED"
            ? "Your saved profile can now be used for deterministic founder matching."
            : data.state === "REVIEWED_UNCONFIRMED"
              ? "You marked the resume suggestions reviewed. Profile details are not saved until you explicitly confirm them."
              : data.state === "AWAITING_REVIEW"
                ? "Your resume is stored privately. Extracted suggestions are still unconfirmed and are not used for matching."
                : "Upload a PDF or DOCX resume to prepare suggestions for your review."}</p>
        </div>
        {data.state === "CONFIRMED" && <Link className="button-secondary" href="/">Go to founder discovery <span aria-hidden="true">↗</span></Link>}
      </section>

      {data.latestResume && !data.latestResume.profileConfirmedAt && (
        <section className="resume-state-card" aria-labelledby="saved-resume-heading">
          <div className="resume-state-copy"><p className="eyebrow">Private resume</p><h2 id="saved-resume-heading">{data.latestResume.originalFileName}</h2><p>{data.latestResume.extractionStatus === "NO_USABLE_TEXT" ? "No selectable text was found. OCR is not supported; you can still enter details manually." : `Uploaded ${formatDate(data.latestResume.createdAt)} · ${data.latestResume.extractionStatus === "EXTRACTED" ? "text extracted" : "processing status: " + data.latestResume.extractionStatus.toLowerCase()}`}</p></div>
          <Link className="button-secondary" href={`/profile/review/${encodeURIComponent(data.latestResume.id)}`}>{data.latestResume.reviewedAt ? "Continue review" : "Review resume"} <span aria-hidden="true">↗</span></Link>
        </section>
      )}
      {newerResume && data.state === "CONFIRMED" && (
        <section className="notice notice-info" role="status">A newer resume, {data.latestResume?.originalFileName}, is awaiting review. Your previously confirmed profile remains available for matching.</section>
      )}

      {data.state === "CONFIRMED" && data.profile && (
        <section className="confirmed-profile" aria-labelledby="confirmed-profile-heading">
          <div className="confirmed-heading"><div><p className="eyebrow">Persisted profile</p><h2 id="confirmed-profile-heading">Your confirmed details</h2></div><span className="confirmed-since">Confirmed {data.confirmedAt ? formatDate(data.confirmedAt) : ""}</span></div>
          <div className="confirmed-summary-grid">
            <article className="profile-detail-card profile-summary-card"><p className="detail-label">Professional summary</p><p className="profile-copy">{data.profile.summary || <span className="missing-profile-value">No summary confirmed.</span>}</p></article>
            <article className="profile-detail-card"><p className="detail-label">Professional interests</p><p className="profile-copy">{data.profile.interests || <span className="missing-profile-value">No interests confirmed.</span>}</p></article>
          </div>
          <div className="confirmed-lists">
            <article className="profile-detail-card"><div className="list-heading"><p className="detail-label">Skills</p><span>{data.profile.skills.length}</span></div>
              {data.profile.skills.length ? <ul className="confirmed-skill-list">{data.profile.skills.map((skill) => <li key={skill.id}><span>{skill.name}</span>{skill.level && <small>{skill.level}</small>}</li>)}</ul> : <p className="missing-profile-value">No skills confirmed.</p>}
            </article>
            <article className="profile-detail-card"><div className="list-heading"><p className="detail-label">Experience</p><span>{data.profile.experiences.length}</span></div>
              {data.profile.experiences.length ? <ul className="confirmed-entry-list">{data.profile.experiences.map((entry) => <li key={entry.id}><strong>{entry.role}</strong><span>{entry.organization}{formatYear(entry.startYear, entry.endYear) ? ` · ${formatYear(entry.startYear, entry.endYear)}` : ""}</span>{entry.description && <p>{entry.description}</p>}</li>)}</ul> : <p className="missing-profile-value">No experience confirmed.</p>}
            </article>
            <article className="profile-detail-card"><div className="list-heading"><p className="detail-label">Education</p><span>{data.profile.education.length}</span></div>
              {data.profile.education.length ? <ul className="confirmed-entry-list">{data.profile.education.map((entry) => <li key={entry.id}><strong>{entry.qualification || entry.institution}</strong><span>{entry.institution}{entry.fieldOfStudy ? ` · ${entry.fieldOfStudy}` : ""}{formatYear(entry.startYear, entry.endYear) ? ` · ${formatYear(entry.startYear, entry.endYear)}` : ""}</span></li>)}</ul> : <p className="missing-profile-value">No education confirmed.</p>}
            </article>
          </div>
          <p className="confirmed-footnote">These details come from your confirmed profile records. Resume extraction suggestions are not shown here.</p>
        </section>
      )}

      <ResumeUploadForm />
      <p className="profile-privacy-note"><span aria-hidden="true">◈</span> Original resumes are kept outside the public web directory. The profile page never displays file contents or storage locations.</p>
    </main>
  );
}
