import { NextResponse } from "next/server";
import { markResumeReviewed, ResumeReviewStateError } from "@/modules/profile/profile-page";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    return NextResponse.json(await markResumeReviewed(id), { status: 200 });
  } catch (error) {
    if (error instanceof ResumeReviewStateError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "The review status could not be saved. Try again." }, { status: 500 });
  }
}
