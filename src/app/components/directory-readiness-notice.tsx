export function DirectoryReadinessNotice() {
  return (
    <aside className="directory-readiness" aria-labelledby="directory-readiness-heading" role="status">
      <span className="directory-readiness-mark" aria-hidden="true">·</span>
      <div>
        <p className="eyebrow">Directory status</p>
        <h2 id="directory-readiness-heading">No eligible founders are available yet.</h2>
        <p>The sourced startup and founder directory is still being prepared while source reuse is reviewed. Discovery is ready; there are no eligible records to assess in this workspace today.</p>
      </div>
    </aside>
  );
}
