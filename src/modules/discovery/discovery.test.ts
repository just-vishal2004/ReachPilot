import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prisma } from "@/lib/prisma";
import { loadDiscoveryData, loadFounderDetail } from "./discovery";
import { POST } from "@/app/api/matches/route";
import DiscoveryPage from "@/app/page";
import FounderDetailPage from "@/app/founders/[founderId]/page";
import { DirectoryReadinessNotice } from "@/app/components/directory-readiness-notice";

vi.mock("server-only", () => ({}));
let syntheticEvidenceCounter = 0;

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("reachpilot-discovery-")) {
    throw new Error("Run discovery tests with npm run test:discovery to use an isolated database.");
  }
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function createConfirmedProfile(userId: string) {
  const user = await prisma.user.upsert({ where: { id: userId }, create: { id: userId }, update: {} });
  const profile = await prisma.professionalProfile.upsert({
    where: { userId: user.id },
    create: { userId: user.id, summary: "Confirmed synthetic profile" },
    update: {},
  });
  const resume = await prisma.resumeDocument.findFirst({ where: { userId: user.id, profileConfirmedAt: { not: null } } }) ?? await prisma.resumeDocument.create({ data: {
      userId: user.id,
      storageKey: `synthetic-discovery-${userId}`,
      originalFileName: "synthetic-resume.pdf",
      mimeType: "application/pdf",
      sizeBytes: 128,
      extractionStatus: "EXTRACTED",
      profileConfirmedAt: new Date("2026-12-01T09:00:00.000Z"),
    } });
  return { user, resume, profile };
}

async function makeEvidence(label: string) {
  syntheticEvidenceCounter += 1;
  const source = await prisma.source.create({ data: {
    sourceType: "COMPANY_WEBSITE",
    title: `Synthetic ${label} source`,
    url: `https://synthetic-${syntheticEvidenceCounter}.example.test/about`,
    accessedAt: new Date("2026-12-01T00:00:00.000Z"),
  } });
  return prisma.evidence.create({ data: { sourceId: source.id, excerpt: `Synthetic evidence states ${label}.`, locator: "Synthetic test section" } });
}

describe("founder discovery data and route behavior", () => {
  it("loads an honest empty state when no confirmed profile, run, or directory exists", async () => {
    const response = await POST();
    expect(response.status).toBe(404);
    const initial = await loadDiscoveryData();
    expect(initial.profile).toBeNull();
    expect(initial.selectedRun).toBeNull();
    expect(initial.history).toEqual([]);
    expect(initial.directoryEmpty).toBe(true);
    const emptyState = renderToStaticMarkup(createElement(DirectoryReadinessNotice));
    expect(emptyState).toContain("No eligible founders are available yet.");
    expect(emptyState).toContain("source reuse is reviewed");
    expect(emptyState).not.toContain("sample");
    const page = await DiscoveryPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });
    expect(isValidElement(page)).toBe(true);
  });

  it("does not run analysis for a saved profile that has not been confirmed", async () => {
    await prisma.user.upsert({ where: { id: "reachpilot-local-user" }, create: { id: "reachpilot-local-user" }, update: {} });
    await prisma.professionalProfile.create({ data: { userId: "reachpilot-local-user", summary: "Unconfirmed synthetic profile" } });
    const response = await POST();
    expect(response.status).toBe(422);
    expect(await prisma.matchRun.count({ where: { userId: "reachpilot-local-user" } })).toBe(0);
  });

  it("creates a history-preserving empty run for a confirmed profile without directory records", async () => {
    const localUserId = "reachpilot-local-user";
    await createConfirmedProfile(localUserId);
    const response = await POST();
    expect(response.status).toBe(201);
    const payload = await response.json() as { matchRunId: string };
    expect(payload.matchRunId).toBeTruthy();
    const page = await loadDiscoveryData();
    expect(page.profile?.confirmed).toBe(true);
    expect(page.selectedRun?.id).toBe(payload.matchRunId);
    expect(page.selectedRun?.results).toEqual([]);
    expect(page.directoryEmpty).toBe(true);
    expect(await prisma.matchRun.count({ where: { userId: localUserId } })).toBe(1);
  });

  it("does not let a requested foreign run replace the local history selection", async () => {
    await prisma.professionalProfile.findUniqueOrThrow({ where: { userId: "reachpilot-local-user" } });
    const foreign = await createConfirmedProfile("synthetic-other-user");
    const foreignRun = await prisma.matchRun.create({ data: {
      userId: foreign.user.id,
      profileId: foreign.profile.id,
      algorithmVersion: "deterministic-v1",
      profileSnapshotJson: "{}",
    } });
    const page = await loadDiscoveryData(foreignRun.id);
    expect(page.selectedRun).toBeNull();
    expect(page.requestedRunUnavailable).toBe(true);
    expect(page.history.every((run) => run.id !== foreignRun.id)).toBe(true);
    expect(foreign.profile.userId).toBe("synthetic-other-user");
  });

  it("withholds malformed persisted explanations rather than crashing the route", async () => {
    const founder = await prisma.founder.create({ data: { name: "Synthetic Malformed Founder" } });
    const run = await prisma.matchRun.findFirstOrThrow({ where: { userId: "reachpilot-local-user" }, orderBy: { createdAt: "desc" } });
    await prisma.matchResult.create({ data: { matchRunId: run.id, founderId: founder.id, score: 87, explanationJson: "{broken" } });
    const page = await loadDiscoveryData(run.id);
    expect(page.selectedRun?.malformedExplanationCount).toBe(1);
    expect(page.selectedRun?.results.find((result) => result.founderId === founder.id)?.explanation).toBeNull();
  });

  it("rejects a foreign-owned match run as a founder detail context", async () => {
    const founder = await prisma.founder.findFirstOrThrow({ where: { name: "Synthetic Malformed Founder" } });
    const foreignRun = await prisma.matchRun.findFirstOrThrow({ where: { userId: "synthetic-other-user" } });
    expect(await loadFounderDetail(founder.id, { runId: foreignRun.id })).toBeNull();
  });

  it("loads only current sourced founder and startup facts with provenance labels and evidence", async () => {
    const founder = await prisma.founder.create({ data: { name: "Synthetic Evidence Founder" } });
    const founderEvidence = await makeEvidence("Synthetic Evidence Founder");
    const founderName = await prisma.founderFact.create({ data: {
      founderId: founder.id,
      key: "name",
      value: founder.name,
      evidenceId: founderEvidence.id,
      provenance: "SOURCE_STATED",
      status: "CURRENT",
    } });
    await prisma.founder.update({ where: { id: founder.id }, data: { selectedNameFactId: founderName.id } });

    const startup = await prisma.startup.create({ data: { name: "Synthetic Evidence Startup" } });
    let selectedNameFactId = "";
    for (const [key, value, provenance] of [
      ["name", startup.name, "SOURCE_STATED"],
      ["country", "India", "SOURCE_STATED"],
      ["headquarters", "Bengaluru", "NORMALIZED"],
      ["sector", "fintech", "SOURCE_STATED"],
      ["website", "https://synthetic-startup.example.test", "UNKNOWN"],
    ]) {
      const evidence = await makeEvidence(`${key}-${value}`);
      const fact = await prisma.startupFact.create({ data: {
        startupId: startup.id,
        key,
        value,
        evidenceId: evidence.id,
        provenance,
        status: "CURRENT",
        ...(provenance === "NORMALIZED" ? { derivationRule: "CITY_NAME_FORMAT_V1", derivationNote: "Normalized the city spelling from the same source." , curatorReviewedAt: new Date("2026-12-02T00:00:00.000Z") } : {}),
      } });
      if (key === "name") selectedNameFactId = fact.id;
    }
    const conflictingSectorEvidence = await makeEvidence("sector conflict");
    await prisma.startupFact.create({ data: {
      startupId: startup.id,
      key: "sector",
      value: "healthcare",
      evidenceId: conflictingSectorEvidence.id,
      provenance: "SOURCE_STATED",
      status: "CONFLICTED",
    } });
    await prisma.startup.update({ where: { id: startup.id }, data: { selectedNameFactId } });
    const relationshipEvidence = await makeEvidence("the founder relationship");
    await prisma.founderStartup.create({ data: { founderId: founder.id, startupId: startup.id, role: "Co-founder", evidenceId: relationshipEvidence.id, status: "CURRENT" } });

    const detail = await loadFounderDetail(founder.id);
    expect(detail?.founderName).toBe("Synthetic Evidence Founder");
    expect(detail?.selectedRelationship?.startupName).toBe("Synthetic Evidence Startup");
    expect(detail?.selectedRelationship?.role).toBe("Co-founder");
    expect(detail?.selectedRelationship?.facts.find((fact) => fact.key === "headquarters")?.provenance).toBe("Normalized");
    expect(detail?.selectedRelationship?.reviewFacts.find((fact) => fact.key === "website")?.provenance).toBe("Legacy provenance unknown");
    expect(detail?.selectedRelationship?.facts.some((fact) => fact.key === "sector")).toBe(false);
    expect(detail?.selectedRelationship?.conflictedFacts.filter((fact) => fact.key === "sector")).toHaveLength(2);
    expect(detail?.selectedRelationship?.relationshipEvidence.excerpt).toContain("the founder relationship");
    expect(detail?.founderFacts.find((fact) => fact.key === "name")?.evidence?.sourceTitle).toContain("Synthetic");
    const page = await FounderDetailPage({ params: Promise.resolve({ founderId: founder.id }), searchParams: Promise.resolve({}) });
    expect(isValidElement(page)).toBe(true);
  });
});
