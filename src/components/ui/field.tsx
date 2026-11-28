import { useId, type ComponentProps, type ReactNode } from "react";

import { cn } from "@/lib/cn";

const CONTROL = cn(
  "block w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink",
  "placeholder:text-ink-muted disabled:bg-canvas disabled:text-ink-muted",
  "aria-[invalid=true]:border-danger",
);

type FieldProps = { label: string; hint?: string; errors?: string[] };

type ControlProps = {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
};

function Field({
  label,
  hint,
  errors,
  children,
}: FieldProps & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = errors?.length ? `${id}-error` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": Boolean(errorId),
        "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
      })}
      {hint ? (
        <p id={hintId} className="mt-1.5 text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {errorId ? (
        <p id={errorId} className="mt-1.5 text-sm font-medium text-danger">
          {errors!.join(". ")}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  hint,
  errors,
  className,
  ...props
}: FieldProps & Omit<ComponentProps<"input">, "id">) {
  return (
    <Field label={label} hint={hint} errors={errors}>
      {(control) => (
        <input {...props} {...control} className={cn(CONTROL, "min-h-11", className)} />
      )}
    </Field>
  );
}

export function TextAreaField({
  label,
  hint,
  errors,
  className,
  rows = 4,
  ...props
}: FieldProps & Omit<ComponentProps<"textarea">, "id">) {
  return (
    <Field label={label} hint={hint} errors={errors}>
      {(control) => (
        <textarea {...props} {...control} rows={rows} className={cn(CONTROL, "py-2", className)} />
      )}
    </Field>
  );
}

export function SelectField({
  label,
  hint,
  errors,
  className,
  ...props
}: FieldProps & Omit<ComponentProps<"select">, "id">) {
  return (
    <Field label={label} hint={hint} errors={errors}>
      {(control) => (
        <select {...props} {...control} className={cn(CONTROL, "min-h-11", className)} />
      )}
    </Field>
  );
}
