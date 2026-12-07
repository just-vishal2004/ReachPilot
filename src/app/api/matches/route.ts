import { NextResponse } from "next/server";
import { MatchRunError, runFounderMatches } from "@/modules/matching/run";

export async function POST() {
  try {
    const run = await runFounderMatches();
    return NextResponse.json({ matchRunId: run.matchRunId, createdAt: run.createdAt }, { status: 201 });
  } catch (error) {
    if (error instanceof MatchRunError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "The matching run could not be completed. Please try again." }, { status: 500 });
  }
}
