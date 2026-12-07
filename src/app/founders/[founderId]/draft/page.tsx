import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/app/components/site-shell";
import { EmailDraftEditor } from "@/app/components/email-draft-editor";
import { EmailDraftError, loadDraftWorkspace } from "@/modules/email/drafts";

export default function DraftPage({
  params,
  searchParams,
}: {
  params: Promise<{ founderId: string }>;
  searchParams: Promise<{ matchResultId?: string | string[]; draftId?: string | string[] }>;
}) {
  return <SiteShell active="outreach"><Suspense fallback={<main className="page-wrap draft-page"><div className="loading-panel" role="status">Loading your writing workspace…</div></main>}><DraftContent params={params} searchParams={searchParams} /></Suspense></SiteShell>;
}

async function DraftContent({
  params,
  searchParams,
}: {
  params: Promise<{ founderId: string }>;
  searchParams: Promise<{ matchResultId?: string | string[]; draftId?: string | string[] }>;
}) {
  await connection();
  const [{ founderId }, query] = await Promise.all([params, searchParams]);
  if (typeof query.matchResultId !== "string") notFound();
  let workspace;
  try { workspace = await loadDraftWorkspace(founderId, query.matchResultId); }
  catch (error) {
    if (error instanceof EmailDraftError && (error.status === 404 || error.status === 409)) notFound();
    throw error;
  }
  return <EmailDraftEditor workspace={workspace} initialDraftId={typeof query.draftId === "string" ? query.draftId : undefined} />;
}
