import { NextResponse } from "next/server";

import { visitorThread } from "@/features/support/queries";
import { currentVisitorHash } from "@/features/support/visitor.server";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** The visitor's own chat, found from their cookie. Nobody else's is reachable. */
export async function GET() {
  const headers = { "cache-control": "no-store" };
  try {
    const keyHash = await currentVisitorHash();
    if (!keyHash) return NextResponse.json({ messages: [], closed: false }, { headers });
    return NextResponse.json(await visitorThread(keyHash), { headers });
  } catch (error) {
    logger.error("Support chat could not be read", { error });
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers });
  }
}
