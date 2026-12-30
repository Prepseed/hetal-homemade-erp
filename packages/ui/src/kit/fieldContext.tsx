"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * What a `<Field>` tells the control inside it: the id of the line under the control that is showing (the error, otherwise the hint) and whether that
 * line is an error. A control reads it with `useFieldControl()` and so sets `aria-describedby` and `aria-invalid` without the caller wiring anything.
 * Server-component compatible on the Field side: `Field` renders this provider (a client component) with plain props.
 */
interface FieldContextValue {
  messageId: string | undefined;
  hasError: boolean;
  /** `id` of the Field's visible `<label>` (only when it has a label and a `htmlFor`): a control that names itself with `aria-labelledby` must include it. */
  labelId?: string | undefined;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export function FieldProvider({ messageId, hasError, labelId, children }: FieldContextValue & { children: ReactNode }) {
  return <FieldContext.Provider value={{ messageId, hasError, labelId }}>{children}</FieldContext.Provider>;
}

type AriaInvalid = boolean | "true" | "false" | "grammar" | "spelling" | undefined;

export interface FieldControlInput {
  /** The control's own `invalid` prop (the red outline). */
  invalid?: boolean | undefined;
  "aria-invalid"?: AriaInvalid;
  /** Ids the caller already points at (an extra hint). They are kept; the field's line is added. */
  "aria-describedby"?: string | undefined;
}

export interface FieldControlAria {
  /** True when the caller said so OR the surrounding `<Field>` is showing an error: draw the red outline with this. */
  invalid: boolean;
  "aria-invalid": AriaInvalid;
  "aria-describedby": string | undefined;
  /** `id` of the surrounding Field's label, or undefined outside a Field / without a label. */
  labelId: string | undefined;
}

/** Space-separated id list without empties or repeats, or undefined when nothing is left. */
export function joinIds(...ids: (string | undefined | null | false)[]): string | undefined {
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id) continue;
    for (const token of id.split(/\s+/)) if (token) seen.add(token);
  }
  return seen.size > 0 ? Array.from(seen).join(" ") : undefined;
}

/**
 * For a form control (the kit's Input, Select, Textarea, Combobox, pickers, Checkbox, Switch and any custom one): merges the caller's own
 * `invalid` / `aria-invalid` / `aria-describedby` with what the surrounding `<Field>` shows. Outside a Field it returns the caller's values.
 *
 * ```tsx
 * const aria = useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": describedBy });
 * <input aria-invalid={aria["aria-invalid"]} aria-describedby={aria["aria-describedby"]} />
 * ```
 */
export function useFieldControl({ invalid, "aria-invalid": ariaInvalid, "aria-describedby": describedBy }: FieldControlInput): FieldControlAria {
  const field = useContext(FieldContext);
  const isInvalid = Boolean(invalid) || ariaInvalid === true || ariaInvalid === "true" || Boolean(field?.hasError);
  return {
    invalid: isInvalid,
    "aria-invalid": isInvalid ? true : ariaInvalid,
    "aria-describedby": joinIds(describedBy, field?.messageId),
    labelId: field?.labelId,
  };
}
