import Link from "next/link";
import { OutreachActions } from "@/app/components/outreach-actions";
import { type OutreachDashboard, type OutreachStatus } from "@/modules/outreach/outreach-schema";

export const STATUS_LABELS: Record<OutreachStatus, string> = {
  DRAFT: "Draft", APPROVED: "Approved", SENT: "Recorded as sent", REPLIED: "Replied", FOLLOW_UP: "Follow-up", CLOSED: "Closed",
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatDateOnly(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value));
}

export function OutreachView({ data, invalidStatusFilter = false }: { data: OutreachDashboard; invalidStatusFilter?: boolean }) {
  const total = Object.values(data.counts).reduce((sum, count) => sum + count, 0);
  return (
    <main className="page-wrap outreach-page">
      <header className="outreach-hero">
        <p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> Local outreach log</p>
        <h1>Keep every next step<br /><em>intentional.</em></h1>
        <p className="hero-description">Track drafts and the follow-through you record yourself. ReachPilot never sends messages or infers delivery.</p>
      </header>

      {data.malformedCount > 0 && <div className="notice notice-warning" role="status">{data.malformedCount} saved draft record(s) did not pass validation and are hidden from this activity view.</div>}
      {invalidStatusFilter && <div className="notice notice-warning" role="status">That status filter was not recognized. Showing all statuses.</div>}

      <section className="outreach-summary" aria-label="Actual outreach records by status">
        {Object.entries(STATUS_LABELS).map(([key, label]) => <div className="outreach-count" key={key}><span>{label}</span><strong>{data.counts[key as OutreachStatus]}</strong></div>)}
      </section>

      <form className="outreach-filters" action="/outreach" method="get">
        <label htmlFor="outreach-search">Search founder, startup or subject<input id="outreach-search" name="q" type="search" maxLength={120} defaultValue={data.search} placeholder="Search your records" /></label>
        <label htmlFor="outreach-status">Status<select id="outreach-status" name="status" defaultValue={data.statusFilter ?? ""}><option value="">All statuses</option>{Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <button className="button-secondary" type="submit">Apply filters</button>
        {(data.search || data.statusFilter) && <Link className="outreach-clear-filter" href="/outreach">Clear</Link>}
      </form>

      {total === 0 ? (
        <section className="outreach-empty">
          <span className="empty-index">01 / ACTIVITY</span><div><p className="eyebrow">Nothing tracked yet</p><h2>Your outreach log starts with a draft.</h2><p>Create a draft from a founder profile, then record each next step here. No sample or imported outreach records are shown.</p></div><Link href="/" className="button-primary">Open discovery <span aria-hidden="true">↗</span></Link>
        </section>
      ) : data.records.length === 0 ? (
        <section className="outreach-empty outreach-filter-empty" role="status"><div><p className="eyebrow">No matching records</p><h2>Nothing matches these filters.</h2><p>Clear one or both filters to view your recorded outreach.</p></div><Link href="/outreach" className="button-secondary">Clear filters</Link></section>
      ) : (
        <section className="outreach-record-list" aria-label="Outreach records">
          <div className="outreach-list-heading"><div><p className="eyebrow">Your activity</p><h2>{data.records.length} {data.records.length === 1 ? "record" : "records"}</h2></div><span className="outreach-history-note">All actions are recorded locally</span></div>
          {data.records.map((record) => (
            <article className="outreach-record-card" key={record.draftId}>
              <div className="outreach-record-top">
                <div className="outreach-record-person"><p className="eyebrow">{record.startupName ?? "Startup context unavailable"}</p><h3><Link href={record.founderUrl ?? `/founders/${encodeURIComponent(record.founderId)}`}>{record.founderName}</Link></h3><p>{record.startupName ? `Founder · ${record.startupName}` : "Founder details"}</p></div>
                <span className={`outreach-status status-${record.status.toLowerCase()}`}>{STATUS_LABELS[record.status]}</span>
              </div>
              <p className="outreach-subject">{record.subject}</p>
              <div className="outreach-record-meta"><span>Last activity <strong>{formatDate(record.lastActivityAt)}</strong></span><span>Next follow-up <strong>{record.nextFollowUpAt ? formatDateOnly(record.nextFollowUpAt) : "Not scheduled"}</strong></span><Link href={record.draftUrl}>Open draft ↗</Link></div>
              {record.events.length > 0 && <details className="outreach-event-history"><summary>Activity history · {record.events.length}</summary><ol>{[...record.events].reverse().map((event) => <li key={event.id}><div className="event-history-heading"><strong>{STATUS_LABELS[event.eventType as OutreachStatus] ?? "Activity recorded"}</strong><time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time></div>{event.followUpAt && <p>Follow-up date: {formatDateOnly(event.followUpAt)}</p>}{event.details && <p className="event-user-note">{event.details}</p>}{(event.subjectSnapshot || event.bodySnapshot) && <details className="event-message-snapshot"><summary>{event.eventType === "SENT" ? "Message recorded as sent" : "Approved message snapshot"}</summary>{event.subjectSnapshot && <p><strong>Subject:</strong> {event.subjectSnapshot}</p>}{event.bodySnapshot && <pre>{event.bodySnapshot}</pre>}</details>}</li>)}</ol></details>}
              <OutreachActions draftId={record.draftId} status={record.status} />
            </article>
          ))}
        </section>
      )}
      <p className="outreach-privacy-note">A “sent” entry means you manually recorded that action. ReachPilot does not send email or verify delivery.</p>
    </main>
  );
}
