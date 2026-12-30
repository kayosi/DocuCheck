// The outbox on Firestore: sends email to buyers, Telegram to checkers, and both to
// the administrators, for the notifications the website has already recorded.
// Port of claim_outbound and record_outbound_result (20261201000200_claims_and_messages.sql)
// and fan_out (20261202000100_notification_routing.sql).
//
// A message is taken in a transaction and not offered again for five minutes, so two
// servers do not send it twice. A failed message is retried with a growing delay, up to
// five attempts. Messages older than a day are no longer worth sending.
//
// NOT TESTED against the live providers: see docs/DELIVERY.md.

import type { EmailConfig, TelegramConfig } from "@/features/outbox/config";
import type { SendResult } from "@/features/outbox/providers";
import type { Store } from "@/lib/store/types";

import { recordSystemFault } from "./claims";
import { ms, type Deps } from "./engine";

const MINUTE = 60_000;
const DAY = 86_400_000;
export const BATCH = 25;
const MAX_ATTEMPTS = 5;

const BUYER_EMAIL = /^(order|claim|payment|paylater|account)\./;
const SELLER_TELEGRAM = /^(job|pool|claim|chat|seller|report|account)\./;

export type Providers = {
  email: EmailConfig;
  telegram: TelegramConfig;
  sendEmail: (config: NonNullable<EmailConfig>, message: { to: string; subject: string; text: string; key: string }) => Promise<SendResult>;
  sendTelegram: (config: NonNullable<TelegramConfig>, message: { text: string; chatId?: string | null }) => Promise<SendResult>;
};

type Target = { channel: "email"; to: string; key: string } | { channel: "telegram"; chatId: string | null };
type Plan = { id: string; title: string; body: string; attempts: number; targets: Target[] };

export type OutboxSummary = { sent: number; failed: number; cancelled: number; unconfigured: string[] };

export async function targetsFor(store: Pick<Store, "get" | "query">, n: Record<string, unknown>, id: string): Promise<Target[]> {
  const kind = n.kind as string;
  if (n.audience === "admin") {
    const admins = await store.query({ collection: "users", where: [["role", "admin"], ["status", "active"]], limit: 20 });
    const targets: Target[] = admins.filter((a) => a.data.email).map((a) => ({ channel: "email" as const, to: a.data.email as string, key: `${id}:${a.path.split("/")[1]}` }));
    targets.push({ channel: "telegram", chatId: null });
    return targets;
  }
  const user = await store.get(`users/${n.userId as string}`);
  if (!user) return [];
  if (user.role === "buyer" && BUYER_EMAIL.test(kind) && user.email) return [{ channel: "email", to: user.email as string, key: id }];
  if (user.role === "seller" && SELLER_TELEGRAM.test(kind)) {
    const seller = await store.get(`sellers/${n.userId as string}`);
    if (seller?.telegramChatId) return [{ channel: "telegram", chatId: seller.telegramChatId as string }];
  }
  return [];
}

/** Takes the next messages for sending. A taken message is not offered again for five minutes. */
async function take(deps: Deps, providers: Providers): Promise<{ plans: Plan[]; cancelled: number }> {
  const now = deps.now().getTime();
  const due = (await deps.store.query({ collection: "notifications", where: [["dispatch", "pending"]], orderBy: ["nextAttemptAt", "asc"], limit: BATCH }))
    .filter((n) => ms(n.data.nextAttemptAt) <= now);
  const plans: Plan[] = [];
  let cancelled = 0;
  for (const n of due) {
    const id = n.path.split("/")[1]!;
    // The transaction may run more than once when another server wins a conflict, so it
    // only returns what it decided; nothing outside is changed until it has committed.
    const decision = await deps.store.transaction(async (tx): Promise<{ plan?: Plan; cancelled?: true } | null> => {
      const current = await tx.get(n.path);
      if (!current || current.dispatch !== "pending" || ms(current.nextAttemptAt) > now) return null;
      if (now - ms(current.at) > DAY) {
        tx.update(n.path, { dispatch: "cancelled", lastError: "Too old to send" });
        return { cancelled: true };
      }
      const targets = await targetsFor(tx, current, id);
      const usable = targets.filter((t) => (t.channel === "email" ? providers.email : providers.telegram));
      if (targets.length === 0) {
        tx.update(n.path, { dispatch: "cancelled", lastError: "Nobody to send this to" });
        return { cancelled: true };
      }
      if (usable.length === 0) {
        // No provider for this channel yet: try again later without counting an attempt.
        tx.update(n.path, { nextAttemptAt: new Date(now + 5 * MINUTE).toISOString() });
        return null;
      }
      const attempts = (current.attempts as number) + 1;
      tx.update(n.path, { attempts, nextAttemptAt: new Date(now + 5 * MINUTE).toISOString() });
      return { plan: { id, title: current.title as string, body: current.body as string, attempts, targets: usable } };
    });
    if (decision?.cancelled) cancelled += 1;
    if (decision?.plan) plans.push(decision.plan);
  }
  return { plans, cancelled };
}

async function record(deps: Deps, plan: Plan, result: SendResult): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const path = `notifications/${plan.id}`;
    const current = await tx.get(path);
    if (!current || current.dispatch !== "pending") return;
    const at = deps.now().toISOString();
    if (result.ok) {
      tx.update(path, { dispatch: "sent", sentAt: at, lastError: null });
      return;
    }
    tx.update(path, {
      dispatch: plan.attempts >= MAX_ATTEMPTS ? "failed" : "pending",
      lastError: result.error.slice(0, 1000),
      nextAttemptAt: new Date(deps.now().getTime() + plan.attempts * plan.attempts * MINUTE).toISOString(),
    });
  });
}

/** Sends queued email and Telegram messages. Safe to run from several servers at once. */
export async function runOutbox(deps: Deps, providers: Providers): Promise<OutboxSummary> {
  const summary: OutboxSummary = { sent: 0, failed: 0, cancelled: 0, unconfigured: [] };
  if (!providers.email) summary.unconfigured.push("email");
  if (!providers.telegram) summary.unconfigured.push("telegram");
  if (summary.unconfigured.length === 2) return summary;

  const { plans, cancelled } = await take(deps, providers);
  summary.cancelled = cancelled;
  for (const plan of plans) {
    let result: SendResult = { ok: true };
    for (const target of plan.targets) {
      const one =
        target.channel === "email"
          ? await providers.sendEmail(providers.email!, { to: target.to, subject: plan.title, text: `${plan.body}\n\nSign in to Academic Tools Hub to see the details.`, key: target.key })
          : await providers.sendTelegram(providers.telegram!, { text: `${plan.title}\n\n${plan.body}`, chatId: target.chatId });
      if (!one.ok) {
        result = one;
        break;
      }
    }
    await record(deps, plan, result);
    if (result.ok) summary.sent += 1;
    else {
      summary.failed += 1;
      // Repeated failure is itself a fault, reported once an hour.
      if (plan.attempts >= 3) await recordSystemFault(deps, "outbound-messages", "Email or Telegram messages keep failing to send. Check the provider settings.").catch(() => undefined);
    }
  }
  return summary;
}
