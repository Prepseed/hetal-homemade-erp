import { useId, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "../lib/cn";
import { FieldProvider } from "./fieldContext";

export interface FieldProps {
  /** Visible label text. */
  label?: ReactNode;
  /**
   * `id` of the control being labelled. Also seeds the ids of the hint/error text (`{htmlFor}-hint`, `{htmlFor}-error`).
   * Without it the label is rendered but not associated with a control (the hint/error still get an id of their own).
   */
  htmlFor?: string;
  /** Helper text under the control. Hidden while an `error` is showing so the two never compete. */
  hint?: ReactNode;
  /** Validation message: an alert icon and the text, rendered with `role="alert"` so assistive tech announces it when it appears. */
  error?: ReactNode;
  /** Appends a red asterisk (red-600: 4.8:1 on white, red-500 was 3.8:1). Purely visual (aria-hidden) - also set `required` on the control itself so it is exposed to AT. */
  required?: boolean;
  /** Appends "(optional)" in muted text. */
  optional?: boolean;
  /** Text used by `optional`. Defaults to "(optional)". */
  optionalLabel?: string;
  className?: string;
  children: ReactNode;
}

/**
 * `aria-describedby` value for a control wrapped in `<Field htmlFor={id}>`: points at the error when one is showing,
 * otherwise at the hint, otherwise undefined. Pass the same `error`/`hint` you gave `Field`.
 * You no longer need it for the kit's own controls (they read the surrounding Field themselves); it stays for a hand-written control.
 */
export function fieldDescribedBy(htmlFor: string | undefined, state: { hint?: ReactNode; error?: ReactNode }): string | undefined {
  if (!htmlFor) return undefined;
  if (state.error) return `${htmlFor}-error`;
  if (state.hint) return `${htmlFor}-hint`;
  return undefined;
}

export interface FieldMessageProps {
  /** Base id; the line gets `{id}-error` or `{id}-hint`. */
  id: string;
  error?: ReactNode;
  hint?: ReactNode;
  className?: string;
}

/**
 * The line under a control: the error (alert icon + red text, `role="alert"`) or, without an error, the hint. Shared by `Field`, `RadioGroup` and
 * anything else that needs the same line. The icon makes the error readable without colour. Renders nothing when both are empty.
 */
export function FieldMessage({ id, error, hint, className }: FieldMessageProps) {
  if (error) {
    return (
      <p id={`${id}-error`} role="alert" className={cn("flex items-start gap-1.5 text-xs text-red-600", className)}>
        <CircleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />
        <span>{error}</span>
      </p>
    );
  }
  if (hint) {
    return (
      <p id={`${id}-hint`} className={cn("text-xs text-slate-500", className)}>
        {hint}
      </p>
    );
  }
  return null;
}

/**
 * Label + control + hint/error wrapper for form rows. Wraps any control (`Input`, `Select`, `Textarea`, `Combobox`, a picker, a custom one).
 *
 * The kit's controls read the Field around them: while an `error` shows they get `aria-invalid="true"` and the red outline, and the error (or the hint)
 * is linked with `aria-describedby`, so this is all it takes:
 * ```tsx
 * <Field label="Phone" htmlFor="phone" error={errors.phone} required>
 *   <Input id="phone" />
 * </Field>
 * ```
 * A hand-written control calls `useFieldControl()` (see ./fieldContext) or sets `aria-describedby={fieldDescribedBy("phone", { error })}` itself.
 * Server-component compatible.
 */
export function Field({ label, htmlFor, hint, error, required, optional, optionalLabel = "(optional)", className, children }: FieldProps) {
  const autoId = useId();
  const messageBase = htmlFor ?? autoId;
  const hasError = Boolean(error);
  const messageId = hasError ? `${messageBase}-error` : hint ? `${messageBase}-hint` : undefined;
  const labelClass = "block text-sm font-medium text-slate-700";
  const labelContent = (
    <>
      {label}
      {required ? (
        <span aria-hidden="true" className="ml-0.5 text-red-600">
          *
        </span>
      ) : null}
      {optional ? <span className="ml-1 font-normal text-slate-500">{optionalLabel}</span> : null}
    </>
  );

  return (
    <div className={cn("space-y-1", className)}>
      {label ? (
        htmlFor ? (
          <label id={`${htmlFor}-label`} htmlFor={htmlFor} className={labelClass}>
            {labelContent}
          </label>
        ) : (
          // No control id to point at: a <label> with no association would be a false promise to assistive tech.
          <span className={labelClass}>{labelContent}</span>
        )
      ) : null}
      <FieldProvider messageId={messageId} hasError={hasError} labelId={label && htmlFor ? `${htmlFor}-label` : undefined}>
        {children}
      </FieldProvider>
      <FieldMessage id={messageBase} error={error} hint={hint} />
    </div>
  );
}
