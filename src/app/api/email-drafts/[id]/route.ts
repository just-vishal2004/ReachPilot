import { NextResponse } from "next/server";
import { EmailDraftError, saveEmailDraft } from "@/modules/email/drafts";
import { draftEditSchema, emailDraftApiResponseSchema } from "@/modules/email/email-draft-schema";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 16_384) {
      return NextResponse.json({ error: "Draft content is too large." }, { status: 413 });
    }
    let body: unknown;
    try { body = await request.json() as unknown; }
    catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 }); }
    const parsed = draftEditSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Add a subject and email body before saving." }, { status: 422 });
    const { id } = await context.params;
    const draft = await saveEmailDraft(id, parsed.data);
    return NextResponse.json(emailDraftApiResponseSchema.parse({ draft }), { status: 200 });
  } catch (error) {
    if (error instanceof EmailDraftError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The draft could not be saved. Try again." }, { status: 500 });
  }
}
