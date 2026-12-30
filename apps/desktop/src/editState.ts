/** Tells the Edit menu which of its commands can do something right now, so the others are greyed. */
import type { EditState } from "./bridge";

const TEXT_TYPES = new Set(["", "text", "search", "url", "tel", "email", "password", "number"]);

function read(): EditState {
  const el = document.activeElement;
  const field = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)) ? el : null;
  const editable = field ? !field.readOnly && !field.disabled : el instanceof HTMLElement && el.isContentEditable;
  const secret = field instanceof HTMLInputElement && field.type === "password";
  // E-mail and number boxes do not say where their selection is: ask the page instead.
  const selected = field && field.selectionStart !== null ? field.selectionStart !== field.selectionEnd : Boolean(window.getSelection()?.toString());
  return {
    undo: editable && document.queryCommandEnabled("undo"),
    redo: editable && document.queryCommandEnabled("redo"),
    cut: editable && selected && !secret,
    copy: selected && !secret,
    paste: editable,
    selectAll: editable && (field ? field.value !== "" : true),
  };
}

let sent = "";
let due: ReturnType<typeof setTimeout> | undefined;

/** `again` after the window comes back: the menu is shared with other windows, and the clipboard may have changed. */
function report(again = false): void {
  if (again) sent = "";
  clearTimeout(due);
  due = setTimeout(() => {
    if (!document.hasFocus()) return;
    const state = read();
    const text = JSON.stringify(state);
    if (text === sent) return;
    sent = text;
    void window.desktop.editState(state);
  }, 40);
}

for (const name of ["selectionchange", "focusin", "focusout", "input", "keyup", "pointerup"]) document.addEventListener(name, () => report(), true);
window.addEventListener("focus", () => report(true));
report(true);
