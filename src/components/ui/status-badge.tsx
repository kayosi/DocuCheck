import { Badge, type Tone } from "./badge";

export type StatusPresentation = { label: string; tone: Tone };

/** Status is always written out; colour only reinforces it. */
export function StatusBadge({ status }: { status: StatusPresentation }) {
  return <Badge tone={status.tone}>{status.label}</Badge>;
}
