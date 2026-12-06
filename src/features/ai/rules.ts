// What buyers are told about the AI services. One place, so every page and the
// legal pages say the same thing.

export const MAX_MESSAGE_CHARS = 8000;

export const CHAT_RETENTION_NOTICE =
  "Each message is deleted automatically 24 hours after it is written. Copy anything you want to keep before then, and delete a chat as soon as you finish with it.";

export const PRIVACY_NOTICE =
  "Your chats are private to your account. What you type is sent to our AI provider to produce an answer. Do not enter passwords, payment details or other people's personal information.";

export const ACCURACY_NOTICE =
  "AI answers can be wrong or incomplete. Check facts and sources yourself. AI output, including any AI detection result, is not proof of who wrote a text.";

export const SERVICE_LABELS = {
  assistant: "AI assistant",
  editor: "Grammar and editing",
  design: "Design helper",
} as const;

export type PlanService = { code: string; name: string; quota: number };

export function describePlanServices(services: PlanService[]): string {
  return services.map((s) => `${s.name}: ${s.quota} messages`).join(", ");
}

export type SubscriptionStatus = "active" | "expired" | "cancelled";

export const SUBSCRIPTION_STATUS: Record<
  SubscriptionStatus,
  { label: string; tone: "success" | "neutral" | "danger" }
> = {
  active: { label: "Active", tone: "success" },
  expired: { label: "Expired", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "danger" },
};
