import { NextResponse } from "next/server";

import { getViewer } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { publicMessageFor } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { firebaseAuthPort } from "@/lib/migration/auth-port";
import { runImport } from "@/lib/migration/import";
import { orderDeps } from "@/features/orders-firebase/runtime";

export const maxDuration = 300;

/**
 * One-time carry-over of standing data from the old Supabase site (docs/CUTOVER_RUNBOOK.md).
 * Off unless MIGRATION_ENABLED=true is set on the server, Firebase is the backend, and an
 * administrator is signed in. ?apply=1 does the import; without it nothing is written.
 */
export async function POST(request: Request) {
  const viewer = await getViewer();
  if (process.env.MIGRATION_ENABLED !== "true" || backend() !== "firebase" || viewer?.role !== "admin") {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  // A cross-site page must not be able to start this.
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) {
    return NextResponse.json({ error: "Not allowed from this page." }, { status: 403 });
  }
  const apply = new URL(request.url).searchParams.get("apply") === "1";
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The file is not valid JSON." }, { status: 400 });
  }
  try {
    const result = await runImport({ ...orderDeps(), auth: firebaseAuthPort() }, { adminId: viewer.id, data: body, apply });
    return NextResponse.json(result);
  } catch (error) {
    logger.error("Migration import failed", { error });
    return NextResponse.json({ error: publicMessageFor(error) }, { status: 400 });
  }
}
