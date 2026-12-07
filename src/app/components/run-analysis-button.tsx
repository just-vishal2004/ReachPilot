"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RunAnalysisButton({ disabled = false, compact = false }: { disabled?: boolean; compact?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function runAnalysis() {
    if (pending || disabled) return;
    setError(null);
    setSuccess(null);
    setPending(true);
    try {
      const response = await fetch("/api/matches", { method: "POST", headers: { Accept: "application/json" } });
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object" || !("matchRunId" in payload) || typeof payload.matchRunId !== "string") {
        const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : "The analysis could not be completed.";
        throw new Error(message);
      }
      setSuccess("Analysis saved. Your new run is in history.");
      router.push(`/?run=${encodeURIComponent(payload.matchRunId)}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The analysis could not be completed. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="run-control">
      <button className={`button-primary${compact ? " button-compact" : ""}`} type="button" onClick={runAnalysis} disabled={disabled || pending}>
        {pending ? <><span className="spinner" aria-hidden="true" /> Analyzing profile…</> : <><span aria-hidden="true">↗</span> Run new analysis</>}
      </button>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {success && <p className="inline-success" role="status">{success}</p>}
      {pending && <p className="sr-only" role="status">A new founder matching analysis is running.</p>}
    </div>
  );
}
