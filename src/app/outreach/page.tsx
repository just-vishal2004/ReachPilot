import { Suspense } from "react";
import { connection } from "next/server";
import { SiteShell } from "@/app/components/site-shell";
import { OutreachView } from "./outreach-view";
import { outreachStatusSchema } from "@/modules/outreach/outreach-schema";
import { loadOutreachDashboard } from "@/modules/outreach/outreach";

export default function OutreachPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; q?: string | string[] }> }) {
  return <SiteShell active="outreach"><Suspense fallback={<main className="page-wrap outreach-page"><div className="loading-panel" role="status">Loading your outreach history…</div></main>}><OutreachContent searchParams={searchParams} /></Suspense></SiteShell>;
}

async function OutreachContent({ searchParams }: { searchParams: Promise<{ status?: string | string[]; q?: string | string[] }> }) {
  await connection();
  const query = await searchParams;
  const rawStatus = typeof query.status === "string" ? query.status : "";
  const statusCheck = rawStatus ? outreachStatusSchema.safeParse(rawStatus) : null;
  const status = statusCheck?.success ? statusCheck.data : null;
  const rawSearch = typeof query.q === "string" ? query.q : "";
  const data = await loadOutreachDashboard({ status, search: rawSearch });
  return <OutreachView data={data} invalidStatusFilter={Boolean(rawStatus && !statusCheck?.success)} />;
}
