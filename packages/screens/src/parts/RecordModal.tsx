/** One modal form for the simple "list of records" screens (catalogue, staff, replies). */
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, errorMessage } from "@hetal/core/client";
import { Button, Modal, Notice, useToast } from "@hetal/ui";
import { SaveKey, dialogKeys, useGoToInvalid } from "./FormDialog";

export function RecordModal<T>({
  title,
  initial,
  save,
  onClose,
  blocked,
  children,
}: {
  title: string;
  initial: T;
  save: (values: T) => Promise<unknown>;
  onClose: () => void;
  /** Why it cannot be saved just yet (something is still uploading), shown on the button. */
  blocked?: string;
  children: (values: T, set: (patch: Partial<T>) => void, fields: Record<string, string>) => ReactNode;
}) {
  const toast = useToast();
  const formId = useId();
  const [values, setValues] = useState<T>(initial);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useGoToInvalid(form, error);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || blocked) return;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await save(values);
      toast.success("Saved");
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError) setFields(err.fields);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      // Outside the scrolling part, so Save is in reach however long the form is.
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form={formId} disabled={busy || Boolean(blocked)}>
            {blocked ?? (busy ? "Saving…" : "Save")} <SaveKey />
          </Button>
        </>
      }
    >
      <form ref={form} id={formId} className="space-y-3" onSubmit={submit} onKeyDown={dialogKeys}>
        {children(values, (patch) => setValues((v) => ({ ...v, ...patch })), fields)}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </form>
    </Modal>
  );
}

export const rupees = (paise: number | null) => (paise === null ? "" : String(paise / 100));
export const paise = (value: string): number | null => (value.trim() === "" ? null : Math.round(Number(value.replace(/[^\d.]/g, "")) * 100));
