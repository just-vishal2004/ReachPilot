"use client";

import { useState } from "react";
import { z } from "zod";

const reviewedResponseSchema = z.object({
  resumeId: z.string().min(1),
  reviewedAt: z.string().datetime({ offset: true }),
  status: z.literal("REVIEWED_UNCONFIRMED"),
}).strict();

const errorResponseSchema = z.object({ error: z.string().trim().min(1).max(300) }).strict();

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function MarkResumeReviewedButton({ resumeId, initialReviewedAt }: { resumeId: string; initialReviewedAt: string | null }) {
  const [reviewedAt, setReviewedAt] = useState(initialReviewedAt);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markReviewed() {
    if (pending || reviewedAt) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/resumes/${encodeURIComponent(resumeId)}/reviewed`, { method: "POST", headers: { Accept: "application/json" } });
      const body: unknown = await response.json();
      if (!response.ok) {
        const parsedError = errorResponseSchema.safeParse(body);
        throw new Error(parsedError.success ? parsedError.data.error : "Could not save this review state. Try again.");
      }
      const parsed = reviewedResponseSchema.safeParse(body);
      if (!parsed.success || parsed.data.resumeId !== resumeId) throw new Error("The server returned an unexpected review status.");
      setReviewedAt(parsed.data.reviewedAt);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save this review state. Try again.");
    } finally {
      setPending(false);
    }
  }

  if (reviewedAt) return <p className="review-marked" role="status">Marked reviewed on {formatDate(reviewedAt)}. Your profile is still unconfirmed.</p>;

  return (
    <div className="review-status-control">
      <div><h3>Come back to confirm later?</h3><p>This records that you reviewed the suggestions. It does not save the edits in this form or confirm profile data.</p></div>
      <button className="button-secondary" type="button" onClick={markReviewed} disabled={pending}>
        {pending ? <><span className="spinner spinner-dark" aria-hidden="true" /> Saving review state…</> : "Mark reviewed for later"}
      </button>
      {error && <p className="inline-error review-status-error" role="alert">{error}</p>}
    </div>
  );
}
