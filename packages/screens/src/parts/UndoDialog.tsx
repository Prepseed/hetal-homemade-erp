/** Undoing something entered by mistake: it says what will happen and asks why, before anything does. */
import { useState, type ReactNode } from "react";
import { Field, Input } from "@hetal/ui";
import { FormDialog, useSave } from "./FormDialog";

export function UndoDialog({
  title,
  submit,
  done,
  onUndo,
  onClose,
  children,
}: {
  title: string;
  submit: string;
  /** What is said once it is done. */
  done: string;
  onUndo: (reason: string) => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const { save, busy, error, fields } = useSave();
  const send = () =>
    void save(async () => {
      await onUndo(reason);
      onClose();
    }, done);
  return (
    <FormDialog title={title} submit={submit} danger busy={busy} error={error} onClose={onClose} onSubmit={send}>
      {children}
      <Field label="Why" htmlFor="undo-reason" error={fields.reason}>
        <Input
          id="undo-reason"
          autoFocus
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            send();
          }}
        />
      </Field>
    </FormDialog>
  );
}
