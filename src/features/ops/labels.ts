export const JOB_LABELS: Record<string, string> = {
  deadlines: "Order deadlines, cancellations and completion",
  unpaid_orders: "Cancelling orders that were never paid for",
  payments: "Payment confirmation",
  pay_later: "Pay-later reminders and suspension",
  new_files: "New-file and deadline notices for checkers",
  daily_summary: "Daily administrator summary",
  outbox: "Sending email and Telegram messages",
  retention: "Removing stored files of finished orders",
  ai_chats: "Deleting AI chats after 24 hours",
  housekeeping: "Housekeeping",
};

export const LATE_KIND_LABELS: Record<string, string> = {
  overdue: "Past its upload deadline",
  due_soon: "Due within the hour",
  missed: "Missed deadline (last 7 days)",
};
