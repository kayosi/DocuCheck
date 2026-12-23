import { Badge, type Tone } from "@/components/ui/badge";

import { STATUS_LABEL } from "../rules";

const TONE: Record<string, Tone> = { open: "info", agreed: "warning", paid: "success", closed: "neutral" };

export function HomeworkStatusBadge({ status }: { status: string }) {
  const label = status === "agreed" ? "Waiting for payment" : (STATUS_LABEL[status] ?? status);
  return <Badge tone={TONE[status] ?? "neutral"}>{label}</Badge>;
}
