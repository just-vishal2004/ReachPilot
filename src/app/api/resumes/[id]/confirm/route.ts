import {
  ProfileConfirmationError,
  confirmResumeProfile,
} from "@/modules/profile/profile-confirmation";
import { ProfileConfirmationSchema } from "@/modules/profile/profile-confirmation-schema";

export const runtime = "nodejs";

function validationResponse(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  return Response.json({
    error: "Review the highlighted profile fields and try again.",
    issues: error.issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    })),
  }, { status: 422 });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send a valid JSON profile." }, { status: 400 });
  }

  const parsed = ProfileConfirmationSchema.safeParse(body);
  if (!parsed.success) return validationResponse(parsed.error);

  const { id } = await context.params;
  try {
    const confirmation = await confirmResumeProfile(id, parsed.data);
    return Response.json({ status: "CONFIRMED", ...confirmation });
  } catch (error) {
    if (error instanceof ProfileConfirmationError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json({ error: "Profile could not be saved. Try again." }, { status: 500 });
  }
}
