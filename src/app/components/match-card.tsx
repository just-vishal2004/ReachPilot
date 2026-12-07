import Link from "next/link";
import type { DiscoveryResult } from "@/modules/discovery/discovery-data";
import type { ProfileMatchSnapshot } from "@/modules/matching/matching-schema";

const COMPONENT_LABELS = [
  ["skills", "Confirmed skills"],
  ["experience", "Work experience"],
  ["interests", "Professional interests"],
  ["summary", "Profile summary"],
  ["founderRole", "Founder role context"],
  ["education", "Education"],
] as const;

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function safeSourceUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatSourceDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(value));
}

export function MatchCard({ result, runId, snapshot, rank }: { result: DiscoveryResult; runId: string; snapshot: ProfileMatchSnapshot | null; rank: number }) {
  const explanation = result.explanation;
  if (!explanation) {
    return (
      <article className="match-card match-card-warning">
        <div className="match-rank">{String(rank).padStart(2, "0")}</div>
        <div><p className="eyebrow">Saved result unavailable</p><h3>Explanation needs review</h3>
          <p className="muted-copy">This saved result did not pass validation, so ReachPilot is withholding its details.</p>
        </div>
      </article>
    );
  }

  const opportunity = explanation.selectedOpportunity;
  const matchedSkillIds = new Set(explanation.components.skills.profileRecordIds);
  const matchedExperienceIds = new Set(explanation.components.experience.profileRecordIds);
  const skillNames = snapshot?.skills.filter((skill) => matchedSkillIds.has(skill.id)).map((skill) => skill.name) ?? [];
  const experiences = snapshot?.experiences.filter((experience) => matchedExperienceIds.has(experience.id)) ?? [];
  const sourceFacts = explanation.supportingFacts;
  const roleLink = `/founders/${encodeURIComponent(result.founderId)}?startupId=${encodeURIComponent(opportunity.startupId)}&runId=${encodeURIComponent(runId)}`;

  return (
    <article className="match-card">
      <div className="match-card-head">
        <span className="match-rank" aria-label={`Rank ${rank}`}>{String(rank).padStart(2, "0")}</span>
        <div className="match-primary">
          <p className="eyebrow">{opportunity.startupName}</p>
          <h3><Link href={roleLink}>{opportunity.founderName}</Link></h3>
          <p className="role-line">{opportunity.founderRole}</p>
        </div>
        <div className="score-stack" aria-label={`Ranking score ${result.score} out of 100`}>
          <span className="score-number">{result.score}</span>
          <span className="score-caption">ranking score</span>
        </div>
      </div>

      <div className="match-meta-row">
        <span className="coverage-pill"><span className="coverage-dot" /> {formatPercent(explanation.evidenceCoverage)} evidence coverage</span>
        <span className="coverage-note">Weighted components with usable information · not confidence</span>
        <Link className="text-link" href={roleLink}>Open founder profile <span aria-hidden="true">↗</span></Link>
      </div>

      <div className="match-content-grid">
        <section className="match-section" aria-labelledby={`signals-${result.id}`}>
          <div className="section-heading-row">
            <div><p className="eyebrow">Why this match</p><h4 id={`signals-${result.id}`}>Signal breakdown</h4></div>
            <span className="micro-label">{explanation.algorithmVersion}</span>
          </div>
          <div className="signal-list">
            {COMPONENT_LABELS.map(([key, label]) => {
              const component = explanation.components[key];
              return (
                <div className="signal-row" key={key}>
                  <div className="signal-topline"><span>{label}</span><span>{component.active ? formatPercent(component.matchedFraction ?? 0) : "Not compared"}</span></div>
                  {component.active ? (
                    <>
                      <div className="signal-track" role="meter" aria-label={`${label} matched fraction`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((component.matchedFraction ?? 0) * 100)}>
                        <span style={{ width: formatPercent(component.matchedFraction ?? 0) }} />
                      </div>
                      <p className="signal-detail">
                        {component.matchedTerms.length ? component.matchedTerms.join(" · ") : "No exact terms matched in this component."}
                      </p>
                    </>
                  ) : <p className="signal-detail">Not compared because profile or directory information is missing.</p>}
                </div>
              );
            })}
          </div>
          {(skillNames.length > 0 || experiences.length > 0) && (
            <div className="relevant-profile">
              {skillNames.length > 0 && <div><span className="detail-label">Matched skills</span><div className="tag-row">{skillNames.map((name) => <span className="term-tag" key={name}>{name}</span>)}</div></div>}
              {experiences.length > 0 && <div><span className="detail-label">Relevant experience</span><ul className="compact-list">{experiences.map((item) => <li key={item.id}><strong>{item.role}</strong> · {item.organization}</li>)}</ul></div>}
            </div>
          )}
          {explanation.missingProfileSignals.length > 0 && (
            <p className="missing-note"><span className="note-icon" aria-hidden="true">i</span> Missing profile signals: {explanation.missingProfileSignals.join(", ")}. Missing information was left out of the score.</p>
          )}
        </section>

        <section className="match-section evidence-section" aria-labelledby={`evidence-${result.id}`}>
          <div className="section-heading-row"><div><p className="eyebrow">Traceable context</p><h4 id={`evidence-${result.id}`}>Sources used</h4></div></div>
          <ul className="evidence-list">
            <li className="evidence-item">
              <span className="evidence-key">Founder role · {explanation.relationshipEvidence.sourceTitle}</span>
              <blockquote>“{explanation.relationshipEvidence.excerpt}”</blockquote>
              {explanation.relationshipEvidence.locator && <span className="evidence-locator">{explanation.relationshipEvidence.locator}</span>}
              {safeSourceUrl(explanation.relationshipEvidence.sourceUrl) && <a className="source-link" href={safeSourceUrl(explanation.relationshipEvidence.sourceUrl)!} target="_blank" rel="noreferrer">View source <span aria-hidden="true">↗</span></a>}
            </li>
            {sourceFacts.map((fact) => (
              <li className="evidence-item" key={fact.factId}>
                <span className="evidence-key">{fact.key}: {fact.value} <span className="provenance-chip">{fact.provenance.replaceAll("_", " ").toLowerCase()}</span></span>
                <span className="evidence-source-title">{fact.sourceTitle} · accessed {formatSourceDate(fact.sourceAccessedAt)}</span>
                <blockquote>“{fact.excerpt}”</blockquote>
                {fact.locator && <span className="evidence-locator">{fact.locator}</span>}
                {safeSourceUrl(fact.sourceUrl) && <a className="source-link" href={safeSourceUrl(fact.sourceUrl)!} target="_blank" rel="noreferrer">View source <span aria-hidden="true">↗</span></a>}
              </li>
            ))}
          </ul>
          <p className="relationship-caveat">{explanation.relationshipReviewLimitation}</p>
        </section>
      </div>
    </article>
  );
}
