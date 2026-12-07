import { NextResponse } from "next/server";
import { createEmailDraft, EmailDraftError } from "@/modules/email/drafts";
import { draftGenerationRequestSchema, emailDraftApiResponseSchema } from "@/modules/email/email-draft-schema";

export async function POST(request: Request, context: { params: Promise<{ founderId: string }> }) {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 16_384) {
      return NextResponse.json({ error: "Draft request is too large." }, { status: 413 });
    }
    let body: unknown;
    try { body = await request.json() as unknown; }
    catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }); }
    const parsed = draftGenerationRequestSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "A valid matching result is required." }, { status: 422 });
    const { founderId } = await context.params;
    const draft = await createEmailDraft(founderId, parsed.data.matchResultId);
    return NextResponse.json(emailDraftApiResponseSchema.parse({ draft }), { status: 201 });
  } catch (error) {
    if (error instanceof EmailDraftError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The draft could not be created. Try again." }, { status: 500 });
  }
}
