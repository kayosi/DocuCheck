import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

// Scheduled jobs are called by an outside scheduler that sends
// "Authorization: Bearer <CRON_SECRET>".

const MIN_SECRET_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

export const jobReply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The refusal to send, or null if the caller is the scheduler. */
export function refuseUnlessScheduler(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    return jobReply({ error: "Scheduled jobs are not configured." }, 503);
  }
  const given = request.headers.get("authorization") ?? "";
  // Compared as digests: equal length, and no hint from timing.
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    return jobReply({ error: "Not authorised." }, 401);
  }
  return null;
}
