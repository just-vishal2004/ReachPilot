import Link from "next/link";

export function SiteShell({ children, active = "discover" }: { children: React.ReactNode; active?: "discover" | "profile" | "outreach" }) {
  return (
    <div className="site-frame">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="ReachPilot home">
          <span className="brand-mark" aria-hidden="true">R</span>
          <span>reachpilot<span className="brand-period">.</span></span>
        </Link>
        <nav className="topnav" aria-label="Main navigation">
          <Link href="/" aria-current={active === "discover" ? "page" : undefined}>Discover</Link>
          <Link href="/profile" aria-current={active === "profile" ? "page" : undefined}>Profile</Link>
          <Link href="/outreach" aria-current={active === "outreach" ? "page" : undefined}>Outreach</Link>
          <span className="nav-local"><span className="status-dot" /> Local workspace</span>
        </nav>
      </header>
      {children}
      <footer className="site-footer">
        <span>ReachPilot <span aria-hidden="true">·</span> Research before outreach</span>
        <span>Local workspace · No email sending</span>
      </footer>
    </div>
  );
}
