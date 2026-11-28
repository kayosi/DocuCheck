import { Alert } from "@/components/ui/alert";
import type { ActionState } from "@/lib/action-state";

export function FormMessage({ state }: { state: ActionState }) {
  if (!state.message) return null;
  return <Alert tone={state.status === "error" ? "danger" : "success"}>{state.message}</Alert>;
}
