"use client";

import { useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { CalendarDays, CircleAlert, Clock } from "lucide-react";
import { cn } from "../../lib/cn";
import { useFieldControl } from "../fieldContext";
import type { FocusTarget, OpenVia, PickerPanel } from "./usePickerPanel";
import { focusSibling } from "../../keyboard/enterAdvance";

/** Props every picker accepts (the shared surface of DatePicker, DateRangePicker, TimePicker and DateTimePicker). */
export interface PickerFieldCommonProps {
  label?: string;
  /** Appends "(optional)" to the label. */
  optional?: boolean;
  /** Text used by `optional`. Defaults to "(optional)". */
  optionalLabel?: string;
  /** Shown when nothing is selected. */
  placeholder?: string;
  disabled?: boolean;
  /** Validation message: red border, `aria-invalid`, and an announced error line under the control. */
  error?: string;
  /** `id` of the text box (the trigger button for the range picker), so an external `<label htmlFor>` can point at it. */
  id?: string;
  /** Renders a hidden input so a plain `<form>` post carries the value (range picker: `{name}From` and `{name}To`). */
  name?: string;
  /** The field must be filled in: hides Clear and sets `required` on the text box. */
  required?: boolean;
  /** Show Clear in the panel (and let an emptied text box clear the value). Defaults to true unless `required`. */
  clearable?: boolean;
  /** Applied to the OUTER element, so width utilities (`w-48`, `w-auto`) behave as expected. Defaults to `w-full`. */
  className?: string;
  /** Tighter control (smaller text, shorter) for a narrow filter rail. */
  compact?: boolean;
  /** Accessible name when there is no visible `label`. */
  "aria-label"?: string;
  /** Id(s) of hint text under the control. Merged with the id of this picker's own error line while `error` is set. */
  "aria-describedby"?: string;
}

interface PickerFieldProps extends PickerFieldCommonProps {
  panel: PickerPanel;
  /** A typed text box plus a button (date, time, date-time) or ONE button (range). */
  typed: boolean;
  icon: "calendar" | "clock";
  /** The current value as shown, "" when empty. */
  text: string;
  /** The current value as stored (`YYYY-MM-DD` ...), "" when empty; compared with a typed result so an unchanged one isn't re-sent. */
  value: string;
  placeholder: string;
  canClear: boolean;
  inputMode?: "numeric" | "text";
  /** Accessible name of the calendar / clock button. */
  triggerLabel: string;
  /** `id` of the panel, for `aria-controls`. */
  dialogId: string;
  /** Typed text -> new value, "" never (an emptied box is handled here), null when it is not usable (unreadable, out of range). */
  parse?: (typed: string) => string | null;
  onTypedCommit?: (value: string) => void;
  /** The panel (a `FloatingPanel`) and any hidden inputs. */
  children?: ReactNode;
}

/**
 * The control shared by all four pickers: label, bordered box (same language as Combobox: rounded-xl, min-h-10, brand-600
 * focus ring), text box or trigger button, calendar / clock icon, error line. It does NOT own the panel; the picker renders a
 * `FloatingPanel` as `children`, driven by `usePickerPanel`.
 *
 * Typing: the text box keeps the user's keystrokes in a local draft and parses them on blur / Enter. An unreadable or
 * out-of-range draft is dropped (the last good value is shown again) and the box is marked invalid, with no message, until
 * the next keystroke, pick or open.
 */
export function PickerField({
  panel,
  typed,
  icon,
  text,
  value,
  placeholder,
  label,
  optional,
  optionalLabel = "(optional)",
  disabled = false,
  error,
  id,
  required,
  canClear,
  className,
  compact,
  inputMode,
  triggerLabel,
  dialogId,
  parse,
  onTypedCommit,
  children,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: PickerFieldProps) {
  const autoId = useId();
  const controlId = id ?? `${autoId}-control`;
  const labelId = `${autoId}-label`;
  const valueId = `${autoId}-value`;
  const errorId = `${autoId}-error`;
  const describedBy = [ariaDescribedBy, error ? errorId : undefined].filter(Boolean).join(" ") || undefined;
  const { floating, inputRef, buttonRef, open, openPanel, closePanel } = panel;
  const { anchorRef, panelRef } = floating;

  const [draft, setDraft] = useState<string | null>(null);
  // The value at the moment an unreadable draft was dropped. Invalid only while the value is still that one, so picking
  // something (which changes the value) clears the mark without an effect.
  const [rejectedAt, setRejectedAt] = useState<string | null>(null);
  const rejected = rejectedAt === value;
  const pointerType = useRef("mouse");

  const Icon = icon === "calendar" ? CalendarDays : Clock;
  const iconSize = compact ? 13 : 16;

  /** False when what was typed could not be read. */
  function commitDraft(): boolean {
    if (draft === null) return true;
    const typedText = draft.trim();
    setDraft(null);
    if (!parse || !onTypedCommit) return true;
    if (typedText === "") {
      // Emptying the box clears the value, but only where Clear is allowed; otherwise the old value simply comes back.
      if (canClear && value !== "") onTypedCommit("");
      return true;
    }
    const parsed = parse(typedText);
    if (parsed === null) {
      setRejectedAt(value);
      return false;
    }
    setRejectedAt(null);
    if (parsed !== value) onTypedCommit(parsed);
    return true;
  }

  function requestOpen(via: OpenVia) {
    setRejectedAt(null);
    openPanel(via);
  }

  function requestClose(target: FocusTarget) {
    closePanel(target);
  }

  function onInputBlur(event: FocusEvent<HTMLInputElement>) {
    commitDraft();
    if (!open) return;
    // Focus left the text box by Tab (or by moving into the panel). Staying inside the field keeps the panel; going anywhere
    // else closes it. A null target (window switch, click on nothing) is left to the outside-press handler.
    const next = event.relatedTarget;
    if (next instanceof Node && !panelRef.current?.contains(next) && !anchorRef.current?.contains(next)) requestClose("none");
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter during IME composition (Gujarati / Hindi input methods) confirms the composed text; it is not a commit.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      commitDraft();
      requestOpen("input-key");
    } else if (event.key === "Enter") {
      // Only swallow Enter when it does something here; otherwise a plain form's Enter-to-submit keeps working.
      if (draft !== null || open) {
        event.preventDefault();
        const read = commitDraft();
        if (open) requestClose("none");
        // As in every other box of a form, Enter goes on to the next field (after this one has re-rendered).
        const input = event.currentTarget;
        const step = event.shiftKey ? -1 : 1;
        if (read) setTimeout(() => focusSibling(input, step), 0);
      }
    } else if (event.key === "Escape") {
      if (open || draft !== null) {
        // Consumed so an enclosing Modal / Drawer doesn't also close.
        event.preventDefault();
        event.stopPropagation();
        setDraft(null);
        setRejectedAt(null);
        if (open) requestClose("none");
      }
    }
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " ") {
      // On keydown, like Combobox: after a pick with Space focus jumps back here mid-press and the keyup would click.
      event.preventDefault();
      if (open) requestClose("button");
      else requestOpen("button");
    }
  }

  // The picker's own error line (and a draft that was rejected) plus the line of a surrounding <Field>.
  const aria = useFieldControl({ invalid: Boolean(error) || rejected, "aria-describedby": describedBy });
  const invalid = aria.invalid;
  const borderClass = open ? "border-brand-600 ring-4 ring-brand-100" : invalid ? "border-red-600" : "border-border-control";

  return (
    <div className={className ?? "w-full"}>
      {label ? (
        <label id={labelId} htmlFor={controlId} className={compact ? "mb-1 block text-xs font-medium text-slate-500" : "mb-1.5 block text-sm font-medium text-slate-700"}>
          {label}
          {/* Same markers as <Field>: a purely visual red asterisk (the text box itself carries `required`) and the muted "(optional)". */}
          {required ? (
            <span aria-hidden="true" className="ml-0.5 text-red-600">
              *
            </span>
          ) : null}
          {optional ? <span className="ml-1 font-normal text-slate-500">{optionalLabel}</span> : null}
        </label>
      ) : null}

      <div
        ref={anchorRef}
        className={cn(
          "relative flex w-full items-center rounded-control border bg-surface shadow-xs transition-[border-color,box-shadow] motion-reduce:transition-none",
          compact ? "min-h-8 text-xs pointer-coarse:min-h-11" : "min-h-[2.125rem] text-sm pointer-coarse:min-h-11",
          disabled ? "cursor-not-allowed bg-slate-50 text-slate-400" : "text-slate-900 hover:border-slate-400",
          "has-[:focus-visible]:border-brand-600 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100",
          borderClass,
        )}
      >
        {typed ? (
          <>
            <input
              ref={inputRef}
              id={controlId}
              type="text"
              inputMode={inputMode}
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              required={required}
              value={draft ?? text}
              placeholder={placeholder}
              aria-label={label ? undefined : ariaLabel}
              aria-invalid={invalid ? true : undefined}
              aria-describedby={aria["aria-describedby"]}
              onChange={(event) => {
                setDraft(event.target.value);
                setRejectedAt(null);
              }}
              // Select all so typing replaces the shown value instead of editing "04 Nov 2026" in the middle.
              onFocus={(event) => event.currentTarget.select()}
              onBlur={onInputBlur}
              onKeyDown={onInputKeyDown}
              onPointerDown={(event) => {
                pointerType.current = event.pointerType;
              }}
              // A mouse / pen click on the box opens the panel (focus stays in the box). A touch tap just focuses it: opening the
              // calendar AND the on-screen keyboard together would cover the panel; the calendar button is right beside it.
              onClick={() => {
                if (!open && pointerType.current !== "touch") requestOpen("input-mouse");
              }}
              className={cn(
                "min-w-0 flex-1 rounded-xl bg-transparent text-slate-900 outline-none placeholder:text-slate-500 disabled:cursor-not-allowed disabled:text-slate-400 pointer-coarse:text-base",
                compact ? "py-1.5 pr-0 pl-2" : "py-1.5 pr-1 pl-2.5",
              )}
            />
            <button
              ref={buttonRef}
              type="button"
              disabled={disabled}
              aria-label={triggerLabel}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? dialogId : undefined}
              onClick={() => (open ? requestClose("button") : requestOpen("button"))}
              onKeyDown={onButtonKeyDown}
              onKeyUp={(event) => {
                if (event.key === " ") event.preventDefault(); // see onButtonKeyDown
              }}
              className={cn(
                "flex shrink-0 items-center justify-center self-stretch rounded-r-xl text-slate-400 transition-colors hover:text-slate-700 focus-visible:text-slate-700 focus-visible:outline-none disabled:cursor-not-allowed disabled:hover:text-slate-400 motion-reduce:transition-none",
                compact ? "w-5 pointer-coarse:w-9" : "w-10",
              )}
            >
              <Icon size={iconSize} aria-hidden="true" />
            </button>
          </>
        ) : (
          <button
            ref={buttonRef}
            id={controlId}
            type="button"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? dialogId : undefined}
            aria-labelledby={label ? `${labelId} ${valueId}` : undefined}
            aria-label={label ? undefined : ariaLabel}
            aria-describedby={aria["aria-describedby"]}
            onClick={() => (open ? requestClose("button") : requestOpen("button"))}
            onKeyDown={onButtonKeyDown}
            onKeyUp={(event) => {
              if (event.key === " ") event.preventDefault();
            }}
            className={cn(
              "flex min-w-0 flex-1 items-center justify-between gap-2 self-stretch rounded-xl text-left outline-none disabled:cursor-not-allowed",
              compact ? "py-1.5 pr-2 pl-2" : "py-1.5 pr-2 pl-2.5",
            )}
          >
            <span id={valueId} className={cn("min-w-0 truncate", text ? "text-slate-900" : "text-slate-500", disabled && "text-slate-400")}>
              {text || placeholder}
            </span>
            <Icon size={iconSize} aria-hidden="true" className="shrink-0 text-slate-400" />
          </button>
        )}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="mt-1 flex items-start gap-1.5 text-xs text-red-600">
          <CircleAlert size={14} aria-hidden="true" className="mt-px shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}

      {children}
    </div>
  );
}
