import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/app/components/site-shell";
import { loadFounderDetail } from "@/modules/discovery/founder-data";

type EvidenceProps = {
  excerpt: string;
  locator: string | null;
  sourceTitle: string;
  sourceUrl: string;
  sourceAccessedAt: string;
};

function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value));
}

function formatFactKey(value: string) {
  return value.replace(/([A-Z])/g, " $1").replaceAll("_", " ");
}

function Evidence({ item }: { item: EvidenceProps }) {
  const url = safeHttpUrl(item.sourceUrl);
  return (
    <div className="detail-evidence">
      <p className="detail-source">{item.sourceTitle} <span>· accessed {formatDate(item.sourceAccessedAt)}</span></p>
      <blockquote>“{item.excerpt}”</blockquote>
      {item.locator && <p className="detail-locator">{item.locator}</p>}
      {url && <a href={url} target="_blank" rel="noreferrer" className="source-link">Open source page <span aria-hidden="true">↗</span></a>}
    </div>
  );
}

function ProvenanceBadge({ label }: { label: string }) {
  const className = label === "Source-stated" ? "provenance-badge provenance-source" : label === "Legacy provenance unknown" ? "provenance-badge provenance-unknown" : "provenance-badge provenance-derived";
  return <span className={className}>{label}</span>;
}

function FactCard({ fact }: { fact: { key: string; value: string; provenance: string; derivationRule: string | null; derivationNote: string | null; curatorReviewedAt: string | null; reviewRequired: boolean; evidence: EvidenceProps | null } }) {
  return (
    <article className="fact-card">
      <div className="fact-heading"><span className="fact-key">{formatFactKey(fact.key)}</span><ProvenanceBadge label={fact.provenance} /></div>
      <p className="fact-value">{fact.value}</p>
      {fact.derivationRule && <p className="fact-derivation"><strong>{fact.derivationRule}</strong>{fact.derivationNote ? ` · ${fact.derivationNote}` : ""}</p>}
      {fact.curatorReviewedAt && <p className="fact-review-date">Curator review recorded {formatDate(fact.curatorReviewedAt)}</p>}
      {fact.reviewRequired && <p className="fact-review-needed">This claim needs provenance review before it can support matching.</p>}
      {fact.evidence && <Evidence item={fact.evidence} />}
    </article>
  );
}

export default function FounderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ founderId: string }>;
  searchParams: Promise<{ startupId?: string | string[]; runId?: string | string[] }>;
}) {
  return (
    <SiteShell>
      <Suspense fallback={<main className="page-wrap founder-page"><div className="loading-panel" role="status">Loading sourced founder details…</div></main>}>
        <FounderDetailContent params={params} searchParams={searchParams} />
      </Suspense>
    </SiteShell>
  );
}

async function FounderDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ founderId: string }>;
  searchParams: Promise<{ startupId?: string | string[]; runId?: string | string[] }>;
}) {
  await connection();
  const [{ founderId }, query] = await Promise.all([params, searchParams]);
  const detail = await loadFounderDetail(founderId, {
    startupId: typeof query.startupId === "string" ? query.startupId : null,
    runId: typeof query.runId === "string" ? query.runId : null,
  });
  if (!detail) notFound();

  const relationship = detail.selectedRelationship;
  return (
      <main className="page-wrap founder-page">
        <div className="breadcrumb-row"><Link href="/" className="text-link">← Back to discovery</Link><span className="micro-label">Founder research</span></div>
        <header className="founder-hero">
          <p className="eyebrow"><span className="hero-orbit" aria-hidden="true" /> Evidence-linked directory profile</p>
          <h1>{detail.founderName ?? "Founder identity needs review"}</h1>
          {relationship ? (
            <p className="founder-role-line"><span>{relationship.startupName ?? "Startup identity needs review"}</span><span aria-hidden="true"> / </span>{relationship.role}</p>
          ) : <p className="founder-role-line">No current founder-startup relationship with usable evidence is recorded.</p>}
          {detail.missingFounderName && <p className="notice notice-warning">The saved founder name does not have a matching current, supported name fact. The directory display name is withheld here.</p>}
          {detail.archived && <p className="notice notice-warning">This founder record is archived. It is shown for research history and is not eligible for new matching runs.</p>}
        </header>

        {detail.conflictedRelationships.length > 0 && (
          <section className="detail-panel conflict-relationship-panel" aria-labelledby="relationship-conflicts-heading">
            <div className="panel-heading"><div><p className="eyebrow">Needs review</p><h2 id="relationship-conflicts-heading">Conflicting founder relationships</h2></div></div>
            <p className="empty-copy">Conflicting relationship assertions are unresolved, so none is presented as the selected current opportunity.</p>
            <div className="fact-list">{detail.conflictedRelationships.map((item) => <article className="fact-card" key={`${item.startupId}-${item.id}`}>
              <div className="fact-heading"><span className="fact-key">{item.startupName ?? "Startup identity needs review"}</span><span className="provenance-badge provenance-unknown">Unresolved relationship</span></div>
              <p className="fact-value">{item.role}</p><Evidence item={item.relationshipEvidence} />
            </article>)}</div>
          </section>
        )}

        {relationship && (
          <section className="detail-panel relationship-panel" aria-labelledby="relationship-heading">
            <div className="panel-heading"><div><p className="eyebrow">Selected opportunity</p><h2 id="relationship-heading">{relationship.startupName ?? "Startup identity needs review"}</h2></div><span className="current-pill"><span className="status-dot" /> Current relationship</span></div>
            <p className="relationship-role">{relationship.role}</p>
            <p className="relationship-caveat">Evidence linkage supports this role claim; the relationship model does not store curator review status.</p>
            <Evidence item={relationship.relationshipEvidence} />
          </section>
        )}

        <div className="detail-columns">
          <section className="detail-panel" aria-labelledby="founder-facts-heading">
            <div className="panel-heading"><div><p className="eyebrow">Founder</p><h2 id="founder-facts-heading">Sourced facts</h2></div></div>
            <p className="provenance-note">Source-stated means the cited page states the claim; ReachPilot does not independently verify it.</p>
            {detail.founderFacts.length > 0 ? <div className="fact-list">{detail.founderFacts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div> : <p className="empty-copy">No additional current, supported founder facts are recorded. A biography or personal details are not inferred.</p>}
            {detail.founderReviewFacts.length > 0 && <div className="review-claims"><h3>Claims needing provenance review</h3><div className="fact-list">{detail.founderReviewFacts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div></div>}
            {detail.conflictedFounderFacts.length > 0 && <div className="conflict-claims"><h3>Conflicting claims</h3><p>These claims are unresolved and are not used as current facts.</p><div className="fact-list">{detail.conflictedFounderFacts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div></div>}
          </section>

          <section className="detail-panel" aria-labelledby="startup-facts-heading">
            <div className="panel-heading"><div><p className="eyebrow">Startup</p><h2 id="startup-facts-heading">Current company facts</h2></div></div>
            <p className="provenance-note">Provenance shows how a value was recorded. Source excerpts remain in their original wording.</p>
            {!relationship ? <p className="empty-copy">No current evidenced startup relationship is available to select.</p> : (
              <>
                {relationship.facts.length > 0 ? <div className="fact-list">{relationship.facts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div> : <p className="empty-copy">No additional current, supported startup facts are recorded.</p>}
                {relationship.reviewFacts.length > 0 && <div className="review-claims"><h3>Claims needing provenance review</h3><div className="fact-list">{relationship.reviewFacts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div></div>}
                {relationship.conflictedFacts.length > 0 && <div className="conflict-claims"><h3>Conflicting claims</h3><p>These claims remain unresolved and are not presented as current facts.</p><div className="fact-list">{relationship.conflictedFacts.map((fact) => <FactCard key={fact.id} fact={fact} />)}</div></div>}
                {relationship.missingFactKeys.length > 0 && <div className="missing-facts"><h3>Not recorded as current supported facts</h3><p>{relationship.missingFactKeys.map(formatFactKey).join(" · ")}</p><span>These are gaps in this directory record, not negative claims about the company.</span></div>}
              </>
            )}
          </section>
        </div>

        <section className="next-step-panel">
          <div className="next-step-icon" aria-hidden="true">✳</div>
          <div><p className="eyebrow">Next step</p><h2>Prepare a thoughtful first note</h2><p>A local, deterministic draft can use your confirmed profile, this saved matching result, and the current evidence shown above. You stay in control; ReachPilot does not send email.</p></div>
          {detail.selectedMatchResultId && relationship && !detail.missingFounderName ? (
            <Link className="button-primary draft-start-button" href={`/founders/${encodeURIComponent(detail.founderId)}/draft?matchResultId=${encodeURIComponent(detail.selectedMatchResultId)}`}>Open email workspace <span aria-hidden="true">↗</span></Link>
          ) : <Link className="coming-soon-pill" href="/">Open a founder from a matching result</Link>}
        </section>
      </main>
  );
}
