import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { SiteShell } from "@/app/components/site-shell";
import { OutreachError, loadOutreachDraft } from "@/modules/outreach/outreach";

const labels: Record<string, string> = { DRAFT: "Draft", APPROVED: "Approved", SENT: "Recorded as sent", REPLIED: "Reply recorded", FOLLOW_UP: "Follow-up", CLOSED: "Closed" };
type OutreachDraftRecord = Awaited<ReturnType<typeof loadOutreachDraft>>;

function date(value: string) { return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }

function safeUrl(value: string) {
  try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null; }
  catch { return null; }
}

export default function OutreachDraftPage({ params }: PageProps<"/outreach/drafts/[draftId]">) {
  return (
    <SiteShell active="outreach">
      <Suspense fallback={<main className="page-wrap outreach-draft-page"><div className="loading-panel" role="status">Loading your saved outreach record…</div></main>}>
        <OutreachDraftContent params={params} />
      </Suspense>
    </SiteShell>
  );
}

async function OutreachDraftContent({ params }: { params: Promise<{ draftId: string }> }) {
  await connection();
  const { draftId } = await params;
  let record: OutreachDraftRecord;
  try { record = await loadOutreachDraft(draftId); }
  catch (error) {
    if (error instanceof OutreachError && (error.status === 404 || error.status === 409)) notFound();
    throw error;
  }
  return <OutreachDraftBody record={record} />;
}

export function OutreachDraftBody({ record }: { record: OutreachDraftRecord }) {
  const { draft } = record;
  const opportunity = draft.personalization.opportunity;
  const editUrl = record.currentMatchResultId
    ? `/founders/${encodeURIComponent(draft.founderId)}/draft?matchResultId=${encodeURIComponent(record.currentMatchResultId)}&draftId=${encodeURIComponent(draft.id)}`
    : null;

  return <main className="page-wrap outreach-draft-page">
    <div className="breadcrumb-row"><Link className="text-link" href="/outreach">← Outreach</Link><span className="micro-label">Saved draft record</span></div>
    <header className="outreach-draft-hero"><p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> {record.startupName}</p><h1>{record.founderName}</h1><p className="hero-description">{opportunity.founderRole} · {labels[draft.status]} · updated {date(draft.updatedAt)}</p>
      <div className="outreach-draft-links"><Link className="button-secondary" href={`/founders/${encodeURIComponent(draft.founderId)}?startupId=${encodeURIComponent(record.startupId)}`}>Open founder and startup ↗</Link>{editUrl && draft.status === "DRAFT" && <Link className="button-primary" href={editUrl}>Edit this draft ↗</Link>}</div>
    </header>
    {!record.currentMatchResultId && <div className="notice notice-warning" role="status">The original matching result is unavailable. This saved draft remains readable, but it cannot be regenerated from that result.</div>}
    {draft.status !== "DRAFT" && <div className="notice notice-info" role="status">This draft is locked after {labels[draft.status].toLowerCase()} status. Historical approval and sent snapshots are preserved in activity events.</div>}
    <section className="outreach-saved-message" aria-labelledby="saved-message-heading"><div className="saved-message-heading"><div><p className="eyebrow">Saved message</p><h2 id="saved-message-heading">{draft.subject}</h2></div><span className={`outreach-status status-${draft.status.toLowerCase()}`}>{labels[draft.status]}</span></div><pre>{draft.body}</pre><p className="outreach-privacy-note">This is a local record. ReachPilot did not send this message or attach a contact address.</p></section>
    <div className="outreach-detail-columns">
      <section className="detail-panel" aria-labelledby="outreach-detail-evidence"><div className="panel-heading"><div><p className="eyebrow">Why this draft was personalized</p><h2 id="outreach-detail-evidence">Saved evidence and profile signals</h2></div></div>
        <ul className="outreach-detail-sources">{draft.personalization.directoryFacts.map((fact) => <li key={fact.factId}><strong>{fact.key}: {fact.value}</strong><span>{fact.provenance.replaceAll("_", " ").toLowerCase()} · {fact.sourceTitle}</span><blockquote>“{fact.excerpt}”</blockquote>{safeUrl(fact.sourceUrl) && <a href={safeUrl(fact.sourceUrl)!} target="_blank" rel="noreferrer">Open source ↗</a>}</li>)}<li><strong>Founder role · {opportunity.relationshipEvidence.sourceTitle}</strong><blockquote>“{opportunity.relationshipEvidence.excerpt}”</blockquote>{safeUrl(opportunity.relationshipEvidence.sourceUrl) && <a href={safeUrl(opportunity.relationshipEvidence.sourceUrl)!} target="_blank" rel="noreferrer">Open source ↗</a>}</li></ul>
        <div className="outreach-detail-signal-list"><h3>Matching signals</h3>{draft.personalization.matchingSignals.map((signal) => <p key={signal.key}><strong>{signal.label}:</strong> {signal.matchedTerms.join(" · ")}</p>)}</div>
      </section>
      <section className="detail-panel" aria-labelledby="outreach-history-heading"><div className="panel-heading"><div><p className="eyebrow">Audit trail</p><h2 id="outreach-history-heading">Recorded actions</h2></div></div>
        {record.events.length ? <ol className="outreach-detail-events">{[...record.events].reverse().map((event) => <li key={event.id}><strong>{labels[event.eventType] ?? "Activity recorded"}</strong><time dateTime={event.createdAt}>{date(event.createdAt)}</time>{event.followUpAt && <p>Follow-up date: {date(event.followUpAt)}</p>}{event.details && <p>{event.details}</p>}{(event.subjectSnapshot || event.bodySnapshot) && <details><summary>Message snapshot</summary><p><strong>{event.subjectSnapshot}</strong></p><pre>{event.bodySnapshot}</pre></details>}</li>)}</ol> : <p className="empty-copy">No status changes have been recorded yet. Draft creation itself does not mark a message approved or sent.</p>}
      </section>
    </div>
  </main>;
}
