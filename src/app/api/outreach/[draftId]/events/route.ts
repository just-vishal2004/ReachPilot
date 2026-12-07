import { NextResponse } from "next/server";
import { OutreachError, transitionOutreachDraft } from "@/modules/outreach/outreach";
import { outreachTransitionRequestSchema, outreachTransitionResponseSchema } from "@/modules/outreach/outreach-schema";

export async function POST(request: Request, context: { params: Promise<{ draftId: string }> }) {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 8192) {
      return NextResponse.json({ error: "Outreach update is too large." }, { status: 413 });
    }
    let body: unknown;
    try { body = await request.json() as unknown; }
    catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }); }
    const parsed = outreachTransitionRequestSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Check the status action and any follow-up date." }, { status: 422 });
    const { draftId } = await context.params;
    const result = await transitionOutreachDraft(draftId, parsed.data);
    return NextResponse.json(outreachTransitionResponseSchema.parse(result), { status: 201 });
  } catch (error) {
    if (error instanceof OutreachError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The outreach update could not be saved. Try again." }, { status: 500 });
  }
}
