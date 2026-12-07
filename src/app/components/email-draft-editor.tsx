"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { emailDraftApiResponseSchema, type DraftWorkspace, type EmailDraftView } from "@/modules/email/email-draft-schema";

function errorFromBody(value: unknown, fallback: string) {
  if (value && typeof value === "object" && "error" in value && typeof value.error === "string" && value.error.length <= 300) return value.error;
  return fallback;
}

function safeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

async function readDraftResponse(response: Response): Promise<EmailDraftView> {
  let body: unknown;
  try { body = await response.json() as unknown; }
  catch { throw new Error("The server returned an unreadable response. Your saved draft remains unchanged."); }
  if (!response.ok) throw new Error(errorFromBody(body, "The draft could not be saved. Try again."));
  const parsed = emailDraftApiResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error("The server returned an invalid draft response. Refresh and try again.");
  return parsed.data.draft;
}

export function EmailDraftEditor({ workspace, initialDraftId }: { workspace: DraftWorkspace; initialDraftId?: string }) {
  const [drafts, setDrafts] = useState(workspace.drafts);
  const [activeId, setActiveId] = useState(workspace.drafts.find((draft) => draft.id === initialDraftId)?.id ?? workspace.drafts[0]?.id ?? null);
  const activeDraft = drafts.find((draft) => draft.id === activeId) ?? null;
  const [subject, setSubject] = useState(activeDraft?.subject ?? "");
  const [body, setBody] = useState(activeDraft?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dirty = Boolean(activeDraft && (subject !== activeDraft.subject || body !== activeDraft.body));
  const isUserEdited = Boolean(activeDraft && (subject !== activeDraft.personalization.generatedContent.subject || body !== activeDraft.personalization.generatedContent.body));
  const canEdit = activeDraft?.status === "DRAFT";

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const warnBeforeInternalNavigation = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
      if (!window.confirm("You have unsaved draft changes. Leave this page and discard them?")) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("beforeunload", warnBeforeLeave);
    window.addEventListener("click", warnBeforeInternalNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warnBeforeLeave);
      window.removeEventListener("click", warnBeforeInternalNavigation, true);
    };
  }, [dirty]);

  const profileFacts = activeDraft?.personalization.profileFacts ?? [];
  const signals = activeDraft?.personalization.matchingSignals ?? [];
  const sourceFacts = activeDraft?.personalization.directoryFacts ?? workspace.currentEvidence;
  const relationshipEvidence = activeDraft?.personalization.opportunity.relationshipEvidence;

  async function saveCurrent(): Promise<EmailDraftView | null> {
    if (!activeDraft) return null;
    setBusy(true); setError(null); setNotice(null);
    try {
      const response = await fetch(`/api/email-drafts/${encodeURIComponent(activeDraft.id)}`, {
        method: "PATCH", headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ subject, body }),
      });
      const saved = await readDraftResponse(response);
      setDrafts((current) => current.map((draft) => draft.id === saved.id ? saved : draft));
      setNotice("Draft saved on this local workspace.");
      return saved;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The draft could not be saved. Try again.");
      return null;
    } finally { setBusy(false); }
  }

  async function generateFirstDraft() {
    setBusy(true); setError(null); setNotice(null);
    try {
      const response = await fetch(`/api/founders/${encodeURIComponent(workspace.founderId)}/drafts`, {
        method: "POST", headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ matchResultId: workspace.matchResultId }),
      });
      const draft = await readDraftResponse(response);
      setDrafts((current) => [draft, ...current]); setActiveId(draft.id);
      setSubject(draft.subject); setBody(draft.body); setNotice("A new deterministic draft is ready for your review.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The draft could not be generated."); }
    finally { setBusy(false); }
  }

  async function regenerate() {
    if (!activeDraft) return;
    if (dirty) {
      const saved = await saveCurrent();
      if (!saved) return;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      const response = await fetch(`/api/email-drafts/${encodeURIComponent(activeDraft.id)}/regenerate`, {
        method: "POST", headers: { Accept: "application/json" },
      });
      const draft = await readDraftResponse(response);
      setDrafts((current) => [draft, ...current]); setActiveId(draft.id);
      setSubject(draft.subject); setBody(draft.body);
      setNotice("A new version was created. Your previous saved version remains in draft history.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "A new version could not be generated."); }
    finally { setBusy(false); }
  }

  async function selectDraft(draft: EmailDraftView) {
    if (dirty && !window.confirm("Discard these unsaved changes and open another saved version?")) return;
    setActiveId(draft.id); setSubject(draft.subject); setBody(draft.body); setError(null); setNotice(null);
  }

  function preventFormSubmit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); }

  return (
    <main className="page-wrap draft-page">
      <div className="breadcrumb-row"><Link className="text-link" href={`/founders/${encodeURIComponent(workspace.founderId)}?startupId=${encodeURIComponent(workspace.startupId)}&runId=${encodeURIComponent(workspace.matchRunId)}`}>← Founder profile</Link><span className="micro-label">Private writing workspace</span></div>
      <header className="draft-hero">
        <p className="eyebrow hero-eyebrow"><span className="hero-orbit" aria-hidden="true" /> Evidence-grounded drafting</p>
        <h1>A thoughtful note<br /><em>starts with context.</em></h1>
        <p className="hero-description">For {workspace.founderName} at {workspace.startupName} · ranking score {workspace.matchingScore}. This local template uses your confirmed profile and the saved match explanation. Nothing is sent.</p>
      </header>

      {!workspace.eligible && <div className="notice notice-warning" role="status">This saved match is no longer eligible for new drafts. Existing drafts remain available to review and edit. {workspace.unavailableReason}</div>}
      {workspace.malformedDraftCount > 0 && <div className="notice notice-warning" role="status">{workspace.malformedDraftCount} saved draft version(s) did not pass explanation validation and are hidden.</div>}
      {error && <div className="draft-feedback draft-feedback-error" role="alert">{error}</div>}
      {notice && <div className="draft-feedback draft-feedback-success" role="status">{notice}</div>}

      <div className="draft-toolbar">
        <div><p className="eyebrow">Draft history</p><p className="draft-toolbar-copy">Regeneration creates a new version and keeps saved edits in earlier versions.</p></div>
        {activeDraft && canEdit && <button type="button" className="button-secondary" onClick={regenerate} disabled={busy || !workspace.eligible}>{busy ? "Working…" : "Regenerate as new version"}</button>}
      </div>
      {drafts.length > 0 && <nav className="draft-history" aria-label="Saved draft versions">{drafts.map((draft) => <button key={draft.id} type="button" className={`draft-history-item${draft.id === activeId ? " draft-history-active" : ""}`} aria-current={draft.id === activeId ? "page" : undefined} onClick={() => void selectDraft(draft)}><strong>Version {draft.personalization.revisionNumber} · {draft.status.replaceAll("_", " ")}</strong><span>{formatDate(draft.updatedAt)}</span></button>)}</nav>}

      {!activeDraft ? (
        <section className="draft-empty-state"><span className="empty-index">01 / WRITE</span><div><h2>Ready to shape a first note?</h2><p>ReachPilot will compose a short editable template from supported names, your selected founder relationship, and matching signals. You can review every input before using the text.</p></div><button type="button" className="button-primary" disabled={!workspace.eligible || busy} onClick={generateFirstDraft}>{busy ? "Preparing…" : "Generate a draft"}<span aria-hidden="true">↗</span></button></section>
      ) : (
        <div className="draft-workspace-grid">
          <section className="draft-editor-panel" aria-labelledby="email-editor-heading">
            <div className="draft-editor-heading"><div><p className="eyebrow">Compose</p><h2 id="email-editor-heading">Email to {workspace.founderName}</h2></div><span className={`draft-origin-pill${isUserEdited ? " draft-origin-edited" : ""}`}>{!canEdit ? `Locked · ${activeDraft.status.replaceAll("_", " ")}` : isUserEdited ? "Edited by you" : "Generated template"}</span></div>
            <p className="draft-editor-intro">Review each sentence, make it sound like you, and save when ready. No contact address is attached.</p>
            <form onSubmit={preventFormSubmit}>
              <label className="draft-field-label" htmlFor="draft-subject">Subject</label>
              <input id="draft-subject" className="draft-subject-input" maxLength={200} value={subject} disabled={!canEdit} onChange={(event) => { setSubject(event.target.value); setNotice(null); }} />
              <div className="draft-body-heading"><label className="draft-field-label" htmlFor="draft-body">Message</label><span>{body.length} / 8000</span></div>
              <textarea id="draft-body" className="draft-body-input" maxLength={8000} rows={18} value={body} disabled={!canEdit} onChange={(event) => { setBody(event.target.value); setNotice(null); }} />
              <div className="draft-save-row"><span className={dirty ? "draft-unsaved-label" : "draft-saved-label"}>{dirty ? "Unsaved changes" : `Saved ${formatDate(activeDraft.updatedAt)}`}</span>{canEdit && <button type="button" className="button-primary" onClick={() => void saveCurrent()} disabled={busy || !dirty}>{busy ? "Saving…" : "Save draft"}</button>}</div>
            </form>
            <p className="draft-no-send-note"><span aria-hidden="true">◈</span> Local draft only · No email address · No sending integration</p>
          </section>

          <aside className="draft-evidence-panel" aria-labelledby="personalization-heading">
            <div className="draft-evidence-heading"><p className="eyebrow">Why these lines appear</p><h2 id="personalization-heading">Personalization record</h2><p>Open each source to inspect what the template used. The role connection is evidence-linked, but the relationship model does not record curator review.</p></div>
            <section className="personalization-section"><h3>Confirmed profile details</h3>{profileFacts.length ? <ul className="personalization-list">{profileFacts.map((fact) => <li key={`${fact.recordType}-${fact.recordId}`}><span>{fact.label}</span><strong>{fact.value}</strong></li>)}</ul> : <p className="personalization-empty">No specific profile record was inserted into the body; matching terms are listed below.</p>}</section>
            <section className="personalization-section"><h3>Matching signals</h3>{signals.length ? <ul className="signal-trace-list">{signals.map((signal) => <li key={signal.key}><span>{signal.label}</span><p>{signal.matchedTerms.join(" · ")}</p></li>)}</ul> : <p className="personalization-empty">No matched signal details are available in this draft.</p>}</section>
            <section className="personalization-section"><h3>Directory evidence</h3>
              {relationshipEvidence && <article className="draft-source-card"><span>Founder role · {relationshipEvidence.sourceTitle}</span><blockquote>“{relationshipEvidence.excerpt}”</blockquote>{relationshipEvidence.locator && <small>{relationshipEvidence.locator}</small>}{safeHttpUrl(relationshipEvidence.sourceUrl) && <a href={safeHttpUrl(relationshipEvidence.sourceUrl)!} target="_blank" rel="noreferrer">Open source ↗</a>}</article>}
              {sourceFacts.map((fact) => <article className="draft-source-card" key={fact.factId}><span>{fact.key}: {fact.value} · {fact.provenance.replaceAll("_", " ").toLowerCase()}</span><small>{fact.sourceTitle} · accessed {formatDate(fact.sourceAccessedAt)}</small><blockquote>“{fact.excerpt}”</blockquote>{fact.locator && <small>{fact.locator}</small>}{safeHttpUrl(fact.sourceUrl) && <a href={safeHttpUrl(fact.sourceUrl)!} target="_blank" rel="noreferrer">Open source ↗</a>}</article>)}
            </section>
            <section className="personalization-section"><h3>Unavailable signals</h3>{activeDraft.personalization.unavailableSignals.length ? <ul className="unavailable-signal-list">{activeDraft.personalization.unavailableSignals.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul> : <p className="personalization-empty">No additional missing signals were recorded for this run.</p>}</section>
          </aside>
        </div>
      )}
    </main>
  );
}
