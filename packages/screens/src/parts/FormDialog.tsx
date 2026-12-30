/** The frame of the delivery, commitment and offer forms: the fields, what went wrong, and the two buttons. */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import { Button, Kbd, Modal, Notice, enterAdvance, keyLabel, useToast } from "@hetal/ui";

/** One save at a time. What the server refused is kept, field by field, beside the message. */
export function useSave() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const running = useRef(false);
  const save = async (work: () => Promise<void>, success: string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await work();
      toast.success(success);
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields(err.fields);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { save, busy, error, fields };
}

/**
 * The keys of a form in a dialog: Enter moves on, Ctrl+Enter (or Ctrl+S) saves from any field, so the last field is not
 * a dead end. Only dialogs: on a whole screen these keys belong to the screen's own shortcuts.
 */
export function dialogKeys(event: KeyboardEvent<HTMLFormElement>): void {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "Enter" || event.key.toLowerCase() === "s")) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.currentTarget.requestSubmit();
    return;
  }
  enterAdvance(event);
}

/** After a refusal the cursor goes to the first field that is wrong, so it is put right without reaching for the mouse. */
export function useGoToInvalid(form: RefObject<HTMLFormElement | null>, refusal: unknown): void {
  useEffect(() => {
    if (refusal) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refusal]);
}

/** The key that saves, printed on the button. Nothing to press it with on a touch screen. */
export const SaveKey = () => <Kbd className="pointer-coarse:hidden">{keyLabel("ctrl+enter")}</Kbd>;

export function FormDialog({
  title,
  submit,
  danger,
  busy,
  error,
  disabled,
  size = "md",
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submit: string;
  danger?: boolean;
  busy: boolean;
  error: string | null;
  disabled?: boolean;
  size?: "md" | "lg";
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  useGoToInvalid(form, error);
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size={size}
      // Outside the scrolling part, so the buttons are in reach however long the form is.
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form={formId} variant={danger ? "danger" : "primary"} disabled={disabled || busy}>
            {busy ? "Saving…" : submit} <SaveKey />
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={formId}
        className="space-y-3"
        onKeyDown={dialogKeys}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          // A picker or a second dialog inside this one must not send this form as well.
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

/** Rupees as typed, to paise. Anything that is not a number counts as nothing. */
export const toPaise = (text: string): number => {
  const value = Math.round(Number(text) * 100);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

export const moneyText = (text: string) => text.replace(/[^\d.]/g, "");

/** Put the cursor in a field on arrival only where there is a mouse: on a phone the keyboard would cover the form. */
export const hasMouse = () => globalThis.matchMedia?.("(pointer: fine)").matches ?? true;
