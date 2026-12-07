import { Suspense } from "react";
import { connection } from "next/server";
import { SiteShell } from "@/app/components/site-shell";
import { ProfileOverview } from "./profile-overview";
import { loadProfilePage } from "@/modules/profile/profile-page";

export default function ProfilePage() {
  return (
    <SiteShell active="profile">
      <Suspense fallback={<main className="page-wrap profile-page"><div className="loading-panel" role="status">Loading your private profile…</div></main>}>
        <ProfileContent />
      </Suspense>
    </SiteShell>
  );
}

async function ProfileContent() {
  await connection();
  return <ProfileOverview data={await loadProfilePage()} />;
}
