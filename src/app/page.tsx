import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { RunAnalysisButton } from "@/app/components/run-analysis-button";
import { MatchCard } from "@/app/components/match-card";
import { SiteShell } from "@/app/components/site-shell";
import { DirectoryReadinessNotice } from "@/app/components/directory-readiness-notice";
import { loadDiscoveryData } from "@/modules/discovery/discovery-data";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

const EXCLUSION_LABELS: Record<string, string> = {
  ARCHIVED_STARTUP: "Startup is archived",
  MISSING_OR_UNSUPPORTED_STARTUP_NAME: "Startup name needs current supporting evidence",
  MISSING_OR_UNSUPPORTED_COUNTRY: "Country claim needs current supporting evidence",
  COUNTRY_NOT_INDIA: "Current country claim is not India",
  MISSING_OR_UNSUPPORTED_HEADQUARTERS: "Headquarters claim needs current supporting evidence",
  UNRESOLVED_REQUIRED_STARTUP_FACT_CONFLICT: "A required startup claim has conflicting evidence",
  ARCHIVED_FOUNDER: "Founder record is archived",
  MISSING_OR_UNSUPPORTED_FOUNDER_NAME: "Founder name needs current supporting evidence",
  UNRESOLVED_FOUNDER_NAME_CONFLICT: "Founder name has conflicting evidence",
  STALE_OR_CONFLICTED_RELATIONSHIP: "Founder relationship is not current",
  MISSING_RELATIONSHIP_ROLE: "Founder role is missing",
  MISSING_OR_UNSUPPORTED_RELATIONSHIP_EVIDENCE: "Founder relationship needs supporting evidence",
  UNRESOLVED_RELATIONSHIP_CONFLICT: "Founder relationship has conflicting claims",
  NO_USABLE_COMPARISON_SIGNALS: "There was not enough profile and directory information to compare",
  ZERO_OVERLAP: "No exact matching terms were found across usable signals",
  NO_FOUNDER_RELATIONSHIP: "No founder-startup relationship is recorded",
  STARTUP_WITHOUT_FOUNDER_RELATIONSHIP: "No current founder relationship is recorded for this startup",
};

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <SiteShell>
      <Suspense fallback={<main className="page-wrap discovery-page"><div className="loading-panel" role="status">Loading your matching workspace…</div></main>}>
        <DiscoveryContent searchParams={searchParams} />
      </Suspense>
    </SiteShell>
  );
}

async function DiscoveryContent({ searchParams }: { searchParams: Promise<{ run?: string | string[] }> }) {
  await connection();
  const query = await searchParams;
  const data = await loadDiscoveryData(typeof query.run === "string" ? query.run : query.run ? "invalid" : undefined);
  const run = data.selectedRun;
  const validResults = run?.results.filter((result) => result.explanation) ?? [];

  return (
    <main className="page-wrap discovery-page">
        <section className="discovery-hero">
          <div className="hero-copy">
            <p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> Founder discovery · India</p>
            <h1>Find your next<br /><em>conversation.</em></h1>
            <p className="hero-description">A focused shortlist of founders, ranked against the professional profile you confirmed. Every result stays connected to its source.</p>
          </div>
          <aside className={`profile-status-card${data.profile?.confirmed ? " is-confirmed" : " is-incomplete"}`} aria-labelledby="profile-status-heading">
            <div className="status-card-top"><span className="status-icon" aria-hidden="true">{data.profile?.confirmed ? "✓" : "○"}</span><span className="micro-label">Your starting point</span></div>
            <h2 id="profile-status-heading">{data.profile?.confirmed ? "Profile confirmed" : data.profile ? "Profile needs confirmation" : "No confirmed profile yet"}</h2>
            <p>{data.profile?.confirmed
              ? `${data.profile.counts.skills} skills · ${data.profile.counts.experience} experience records · ${data.profile.counts.education} education records`
              : "Matching uses only the details you reviewed and confirmed. Extracted resume suggestions stay private and are never used directly."}</p>
            {data.profile?.confirmed && data.profile.confirmedResumeId && <Link href={`/profile/review/${encodeURIComponent(data.profile.confirmedResumeId)}`} className="subtle-link">Review your profile <span aria-hidden="true">↗</span></Link>}
            {!data.profile?.confirmed && data.reviewResumeId && <Link href={`/profile/review/${encodeURIComponent(data.reviewResumeId)}`} className="subtle-link">Continue profile review <span aria-hidden="true">↗</span></Link>}
            {!data.profile?.confirmed && !data.reviewResumeId && <Link href="/profile" className="subtle-link">Set up your profile <span aria-hidden="true">↗</span></Link>}
          </aside>
        </section>

        <section className="analysis-toolbar" aria-label="Matching analysis controls">
          <div className="toolbar-heading"><span className="live-indicator" aria-hidden="true" /><div><p className="eyebrow">Deterministic matching</p><p className="toolbar-description">Exact profile signals, sourced directory facts, no generated claims.</p></div></div>
          <RunAnalysisButton disabled={!data.profile?.confirmed} />
        </section>

        {data.requestedRunInvalid && <div className="notice notice-warning" role="status">That run reference is not valid. Showing the latest run instead.</div>}
        {data.requestedRunUnavailable && <div className="notice notice-warning" role="status">That run is not available in this local profile. It may belong to another workspace.</div>}

        {data.directoryEmpty && !run && <DirectoryReadinessNotice />}

        {data.history.length > 0 && (
          <nav className="run-history" aria-label="Previous matching analyses">
            <span className="history-label">Past analyses</span>
            {data.history.map((item) => (
              <Link key={item.id} href={`/?run=${encodeURIComponent(item.id)}`} className={`history-chip${run?.id === item.id ? " history-chip-active" : ""}`} aria-current={run?.id === item.id ? "page" : undefined}>
                {formatDate(item.createdAt)} <span>{item.algorithmVersion}</span>
              </Link>
            ))}
          </nav>
        )}

        {!data.profile?.confirmed && (
          <section className="empty-state profile-empty">
            <span className="empty-index">01 / PROFILE</span>
            <div><h2>Start with what you’ve confirmed.</h2><p>ReachPilot does not score raw resume extraction. Review a resume and confirm the details first; only those confirmed profile records can inform matching.</p></div>
            <Link className="button-secondary" href={data.reviewResumeId ? `/profile/review/${encodeURIComponent(data.reviewResumeId)}` : "/profile"}>{data.reviewResumeId ? "Review saved resume" : "Set up your profile"} <span aria-hidden="true">↗</span></Link>
          </section>
        )}

        {data.profile?.confirmed && !run && (
          <section className="empty-state first-run-empty">
            <span className="empty-index">02 / ANALYSIS</span>
            <div><h2>Your profile is ready to compare.</h2><p>Run an analysis to create a saved, explainable snapshot. Each run is kept in your history using the button above.</p></div>
          </section>
        )}

        {run && (
          <section className="results-section" aria-labelledby="results-heading">
            <div className="results-heading-row">
              <div><p className="eyebrow">Analysis · {formatDate(run.createdAt)}</p><h2 id="results-heading">Founder shortlist</h2><p className="results-subtitle">Ranking score orders candidates; evidence coverage shows how much information could be compared.</p></div>
              {validResults.length > 0 && <span className="result-count">{validResults.length} ranked {validResults.length === 1 ? "founder" : "founders"}</span>}
            </div>
            {run.malformedSnapshot && <div className="notice notice-warning" role="status">The saved profile snapshot could not be validated. Some historical profile details are withheld.</div>}
            {run.malformedExplanationCount > 0 && <div className="notice notice-warning" role="status">{run.malformedExplanationCount} saved result {run.malformedExplanationCount === 1 ? "explanation was" : "explanations were"} malformed and has been withheld.</div>}
            {run.malformedExclusions && <div className="notice notice-warning" role="status">Saved exclusion details could not be validated and are not shown.</div>}

            {validResults.length > 0 ? (
              <div className="match-list">{validResults.map((result, index) => <MatchCard key={result.id} result={result} runId={run.id} snapshot={run.profileSnapshot} rank={index + 1} />)}</div>
            ) : (
              <div className="empty-state no-results-state">
                <span className="empty-index">NO RANKED FOUNDERS</span>
                <div><h3>{run.malformedExplanationCount > 0 ? "Saved result details are unavailable." : data.directoryEmpty ? "The directory is still being curated." : "No eligible matches in this run."}</h3><p>{run.malformedExplanationCount > 0
                  ? "ReachPilot withheld malformed saved explanations rather than guessing what they contained. Run a new analysis after reviewing the directory records."
                  : data.directoryEmpty
                    ? "No startup and founder records are available yet. ReachPilot will show opportunities here once the sourced directory is ready. No placeholder founders are displayed."
                    : "Candidates without the required current evidence or usable profile comparisons are excluded. Missing information is not treated as negative evidence."}</p></div>
                {data.directoryEmpty && run.malformedExplanationCount === 0 && <span className="curation-note">Directory data is held until source reuse review is complete.</span>}
              </div>
            )}

            {!run.malformedExclusions && run.exclusions && run.exclusions.exclusions.length > 0 && (
              <details className="exclusion-panel">
                <summary><span>Not ranked in this run</span><span className="exclusion-count">{run.exclusions.exclusions.length}</span><span className="summary-chevron" aria-hidden="true">⌄</span></summary>
                <p className="exclusion-intro">These records failed an eligibility or data-coverage check. They are not recommendations.</p>
                <ul className="exclusion-list">{run.exclusions.exclusions.map((item, index) => (
                  <li key={`${item.reason}-${item.founderId ?? item.startupId ?? "run"}-${index}`}>
                    <span className="exclusion-mark" aria-hidden="true">—</span>
                    <div><strong>{EXCLUSION_LABELS[item.reason] ?? "Not eligible for ranking"}</strong><p>{item.detail}</p></div>
                  </li>
                ))}</ul>
              </details>
            )}
          </section>
        )}

        <aside className="privacy-footnote"><span className="privacy-lock" aria-hidden="true">◈</span><p>Local-first by design. Your confirmed profile and match history stay in this workspace. ReachPilot does not send email.</p></aside>
    </main>
  );
}
