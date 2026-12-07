import { NextResponse } from "next/server";
import { EmailDraftError, regenerateEmailDraft } from "@/modules/email/drafts";
import { emailDraftApiResponseSchema } from "@/modules/email/email-draft-schema";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const draft = await regenerateEmailDraft(id);
    return NextResponse.json(emailDraftApiResponseSchema.parse({ draft }), { status: 201 });
  } catch (error) {
    if (error instanceof EmailDraftError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "A new draft version could not be generated. Try again." }, { status: 500 });
  }
}
