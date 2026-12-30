/**
 * Enter moves to the next field, Shift+Enter to the previous one: how Tally and the billing software staff already
 * know behaves, so a whole order can be typed without the mouse. Put the returned handler on the form element.
 */
import type { KeyboardEvent } from "react";

const FIELD = 'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [data-enter-stop]:not(:disabled)';

export function focusSibling(from: HTMLElement, step: 1 | -1): boolean {
  const root = from.closest("form, [data-enter-root]");
  if (!root) return false;
  // A group of radios is one stop (its chosen option), as in a Windows dialog: arrows choose, Enter moves on.
  const otherRadio = (el: HTMLElement) => el instanceof HTMLInputElement && el.type === "radio" && !el.checked && el !== from;
  const fields = [...root.querySelectorAll<HTMLElement>(FIELD)].filter((el) => el.tabIndex !== -1 && el.offsetParent !== null && !otherRadio(el));
  const next = fields[fields.indexOf(from) + step];
  if (!next) return false;
  next.focus();
  if (next instanceof HTMLInputElement && next.type !== "checkbox") next.select();
  return true;
}

export function enterAdvance(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Enter" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement;
  if (!target.matches(FIELD) || target.tagName === "TEXTAREA") return;
  // Never let Enter in a field submit the form by accident.
  event.preventDefault();
  focusSibling(target, event.shiftKey ? -1 : 1);
}
