import "server-only";

import { prisma } from "@/lib/prisma";

const LOCAL_USER_ID = "reachpilot-local-user";

/** Resolve the single local account on the server; callers never supply its ID. */
export async function resolveLocalUserId(): Promise<string> {
  const user = await prisma.user.upsert({
    where: { id: LOCAL_USER_ID },
    create: { id: LOCAL_USER_ID },
    update: {},
    select: { id: true },
  });
  return user.id;
}
