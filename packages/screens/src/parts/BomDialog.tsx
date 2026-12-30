/** The frame of the BOM and batch forms: Enter goes to the next field, Ctrl+Enter saves from any of them. */
import { useId, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Button, Modal, Notice, enterAdvance, keyLabel } from "@hetal/ui";

export function WorkDialog({
  title,
  submit,
  busy,
  error,
  disabled,
  focusSubmit,
  size = "xl",
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submit: string;
  busy: boolean;
  error: string | null;
  disabled?: boolean;
  /** Everything is already filled in: one press of Enter saves it. */
  focusSubmit?: boolean;
  size?: "lg" | "xl";
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  const keys = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    } else enterAdvance(event);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size={size}
      // Outside the scrolling part, so the buttons are in reach however long the form is.
      footer={
        <>
          <span className="mr-auto self-center text-xs text-slate-500 max-sm:hidden">
            Enter: next field · {keyLabel("ctrl+enter")}: save · Esc: close
          </span>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            type="submit"
            form={formId}
            autoFocus={focusSubmit}
            disabled={disabled || busy}
            // It may hold the focus on arrival, and Ctrl+Enter must save from here too.
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.click();
              }
            }}
          >
            {busy ? "Saving…" : submit}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onKeyDown={keys}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled && !busy) onSubmit();
        }}
      >
        {children}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}
