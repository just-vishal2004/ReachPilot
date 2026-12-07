"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import type { OutreachStatus } from "@/modules/outreach/outreach-schema";
import { outreachTransitionResponseSchema } from "@/modules/outreach/outreach-schema";

type ActionStatus = Exclude<OutreachStatus, "DRAFT">;
const errorSchema = z.object({ error: z.string().trim().min(1).max(300) }).strict();

const ACTIONS: Record<OutreachStatus, ActionStatus[]> = {
  DRAFT: ["APPROVED", "CLOSED"],
  APPROVED: ["SENT", "CLOSED"],
  SENT: ["REPLIED", "FOLLOW_UP", "CLOSED"],
  REPLIED: ["FOLLOW_UP", "CLOSED"],
  FOLLOW_UP: ["FOLLOW_UP", "REPLIED", "CLOSED"],
  CLOSED: [],
};

const LABELS: Record<ActionStatus, string> = {
  APPROVED: "Approve draft", SENT: "Record as sent", REPLIED: "Record a reply",
  FOLLOW_UP: "Schedule follow-up", CLOSED: "Close record",
};

export function OutreachActions({ draftId, status }: { draftId: string; status: OutreachStatus }) {
  const router = useRouter();
  const [action, setAction] = useState<ActionStatus | null>(null);
  const [followUpDate, setFollowUpDate] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submit() {
    if (!action || busy) return;
    if (action === "SENT" && !window.confirm("Record that you sent this email manually? ReachPilot will not send it or verify delivery.")) return;
    if (action === "FOLLOW_UP" && !followUpDate) { setError("Choose a follow-up date first."); return; }
    setBusy(true); setError(null); setSuccess(null);
    try {
      const response = await fetch(`/api/outreach/${encodeURIComponent(draftId)}/events`, {
        method: "POST", headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          status: action,
          ...(details.trim() ? { details: details.trim() } : {}),
          ...(action === "FOLLOW_UP" ? { followUpAt: new Date(`${followUpDate}T12:00:00.000Z`).toISOString() } : {}),
        }),
      });
      let body: unknown;
      try { body = await response.json() as unknown; }
      catch { throw new Error("The server returned an unreadable response. Try again."); }
      if (!response.ok) {
        const parsedError = errorSchema.safeParse(body);
        throw new Error(parsedError.success ? parsedError.data.error : "The outreach action could not be recorded.");
      }
      const parsed = outreachTransitionResponseSchema.safeParse(body);
      if (!parsed.success || parsed.data.draftId !== draftId || parsed.data.status !== action) throw new Error("The server returned an unexpected outreach status.");
      setSuccess(action === "SENT" ? "Recorded as sent by you. Delivery is not verified." : `${LABELS[action]} recorded.`);
      setAction(null); setDetails(""); setFollowUpDate("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The outreach action failed. Try again.");
    } finally { setBusy(false); }
  }

  if (status === "CLOSED") return <div className="outreach-action-area"><p className="outreach-closed-note">This record is closed. Its history remains available above.</p>{success && <p role="status" className="outreach-action-success">{success}</p>}</div>;

  return (
    <div className="outreach-action-area">
      {success && <p role="status" className="outreach-action-success">{success}</p>}
      <div className="outreach-action-buttons">{ACTIONS[status].map((nextStatus) => <button key={nextStatus} type="button" className={nextStatus === "SENT" ? "button-primary outreach-action-primary" : "button-secondary outreach-action-button"} onClick={() => { setAction(nextStatus); setError(null); setSuccess(null); }}>{LABELS[nextStatus]}</button>)}</div>
      {action && <section className="outreach-action-form" aria-label={`${LABELS[action]} details`}>
        <div className="outreach-action-form-heading"><p className="eyebrow">Confirm action</p><h4>{LABELS[action]}</h4></div>
        {action === "FOLLOW_UP" && <label className="outreach-action-label" htmlFor={`followup-${draftId}`}>Follow-up date<input id={`followup-${draftId}`} type="date" value={followUpDate} onChange={(event) => setFollowUpDate(event.target.value)} /></label>}
        {(action === "REPLIED" || action === "CLOSED" || action === "FOLLOW_UP") && <label className="outreach-action-label" htmlFor={`detail-${draftId}`}>{action === "REPLIED" ? "Your note about the reply (optional)" : action === "CLOSED" ? "Closing note (optional)" : "Follow-up note (optional)"}<textarea id={`detail-${draftId}`} rows={2} maxLength={1000} value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Only record details you know" /></label>}
        {action === "SENT" && <p className="outreach-action-caveat">This records your manual action only. It does not send the email or confirm delivery.</p>}
        {error && <p className="outreach-action-error" role="alert">{error}</p>}
        <div className="outreach-action-form-buttons"><button type="button" className="button-primary" onClick={submit} disabled={busy || (action === "FOLLOW_UP" && !followUpDate)}>{busy ? "Recording…" : `Confirm ${LABELS[action].toLowerCase()}`}</button><button type="button" className="outreach-cancel-action" onClick={() => { setAction(null); setError(null); }}>Cancel</button></div>
      </section>}
    </div>
  );
}
