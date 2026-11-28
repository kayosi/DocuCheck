import { TextField } from "@/components/ui/field";
import type { ActionState } from "@/lib/action-state";

/** The sign-in field: an email address, or also a phone number when enabled. */
export function IdentifierField({
  allowPhone,
  state,
}: {
  allowPhone: boolean;
  state: ActionState;
}) {
  return (
    <TextField
      label={allowPhone ? "Email address or phone number" : "Email address"}
      name="identifier"
      type={allowPhone ? "text" : "email"}
      autoComplete={allowPhone ? "username" : "email"}
      autoCapitalize="none"
      spellCheck={false}
      required
      defaultValue={state.values?.identifier}
      errors={state.fieldErrors?.identifier}
    />
  );
}
