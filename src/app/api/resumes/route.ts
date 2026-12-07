import { createResumeUpload, isResumePersistenceError, ResumeUploadError } from "@/modules/profile/resume-upload";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const result = await createResumeUpload(request);
    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof ResumeUploadError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    if (isResumePersistenceError(error)) {
      return Response.json(
        { error: error.message },
        { status: 500 },
      );
    }
    return Response.json({ error: "Resume upload failed. Try again." }, { status: 500 });
  }
}
