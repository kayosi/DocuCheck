import { LogOut } from "lucide-react";

import { SubmitButton } from "@/components/ui/submit-button";
import { signOutAction } from "@/features/auth/actions";
import type { Viewer } from "@/features/auth/session";

import { ROLE_LABELS } from "./navigation";

export function AccountSummary({ viewer }: { viewer: Viewer }) {
  return (
    <div>
      <p className="truncate font-semibold">{viewer.fullName || viewer.email || viewer.signInPhone}</p>
      <p className="truncate text-sm text-ink-muted">{ROLE_LABELS[viewer.role]}</p>
      <form action={signOutAction} className="mt-3">
        <SubmitButton variant="secondary" size="sm" className="w-full" pendingLabel="Signing out">
          <LogOut aria-hidden className="size-4" />
          Sign out
        </SubmitButton>
      </form>
    </div>
  );
}
