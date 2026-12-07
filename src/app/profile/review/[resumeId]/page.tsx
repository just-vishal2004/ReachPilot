import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import ReviewForm from "./review-form";
import { SiteShell } from "@/app/components/site-shell";
import { MarkResumeReviewedButton } from "@/app/components/mark-resume-reviewed-button";
import { loadResumeReview } from "@/modules/profile/resume-review";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function ResumeReviewPage({ params }: PageProps<"/profile/review/[resumeId]">) {
  return (
    <SiteShell active="profile">
      <Suspense fallback={<main className="page-wrap review-page"><div className="loading-panel" role="status">Loading your private resume review…</div></main>}>
        <ResumeReviewContent params={params} />
      </Suspense>
    </SiteShell>
  );
}

async function ResumeReviewContent({ params }: { params: Promise<{ resumeId: string }> }) {
  await connection();
  const { resumeId } = await params;
  return <ResumeReviewBody review={await loadResumeReview(resumeId)} />;
}

export function ResumeReviewBody({ review }: { review: Awaited<ReturnType<typeof loadResumeReview>> }) {
  if (!review) {
    return (
      <main className="page-wrap review-page review-unavailable">
        <Link href="/profile" className="text-link">← Back to profile</Link>
        <h1>Resume unavailable</h1>
        <p>This resume could not be found for the local profile.</p>
        <Link href="/profile" className="button-secondary">Return to your profile</Link>
      </main>
    );
  }

  return (
    <main className="page-wrap review-page">
      <header className="review-hero">
        <Link href="/profile" className="text-link">← Profile</Link>
        <p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> Private profile review</p>
        <h1>Review what belongs<br /><em>in your profile.</em></h1>
        <p className="hero-description">Review extracted suggestions beside your saved profile. Nothing changes until you confirm.</p>
      </header>

      <section className="review-status-card" aria-labelledby="resume-status">
        <div className="review-status-heading"><div><p className="eyebrow">Resume file</p><h2 id="resume-status">{review.resume.extractionStatus.replaceAll("_", " ")}</h2></div><span className="review-private-label"><span aria-hidden="true">◈</span> Private file</span></div>
        <p className="review-file-name">{review.resume.originalFileName}</p>
        {review.resume.extractionStatus === "NO_USABLE_TEXT" && (
          <p className="review-callout review-callout-warning">No selectable text was found. Scanned PDFs and OCR are not supported. You can still enter profile details manually.</p>
        )}
        {!review.suggestionsAvailable && review.resume.extractionStatus !== "NO_USABLE_TEXT" && (
          <p className="review-callout review-callout-warning">Saved suggestions could not be validated, so none are shown.</p>
        )}
        {review.resume.profileConfirmedAt && (
          <p className="review-callout review-callout-success">This resume was last confirmed on {formatDate(review.resume.profileConfirmedAt)}.</p>
        )}
        {!review.resume.profileConfirmedAt && <MarkResumeReviewedButton resumeId={review.resume.id} initialReviewedAt={review.resume.reviewedAt} />}
      </section>

      {review.profile && (
        <section className="review-existing-card">
          <div><p className="eyebrow">Already saved</p><h2>Existing confirmed profile</h2>
            <p>These details are preloaded for editing and remain unless you change or remove them.</p></div>
          <div className="review-record-counts">
            <span><strong>{review.profile.skills.length}</strong> skills</span>
            <span><strong>{review.profile.education.length}</strong> education entries</span>
            <span><strong>{review.profile.experiences.length}</strong> experience entries</span>
          </div>
        </section>
      )}

      <ReviewForm resumeId={review.resume.id} suggestions={review.suggestions} existingProfile={review.profile} />
    </main>
  );
}
