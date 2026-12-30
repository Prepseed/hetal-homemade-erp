/** "Export to Excel", as one button or as a list of files. Shown only for what this person may download; Alt+X everywhere. */
import { useRef } from "react";
import { FileSpreadsheet } from "lucide-react";
import type { ExportKind } from "@hetal/core";
import type { Params } from "@hetal/core/client";
import { Button, MenuButton, keyLabel, useShortcuts, type MenuButtonHandle } from "@hetal/ui";
import { useCan } from "../context";
import { exportPermission, useExport } from "./download";

export function ExportButton({ kind, params, group, disabled }: { kind: ExportKind; params?: Params; group: string; disabled?: boolean }) {
  const can = useCan();
  const { busy, run } = useExport();
  const allowed = can(exportPermission(kind));

  useShortcuts([{ keys: "alt+x", label: "Export to Excel", group, bar: true, disabled: !allowed || disabled, run: () => void run(kind, params) }]);

  if (!allowed) return null;
  return (
    <Button variant="secondary" loading={busy} disabled={disabled} title={keyLabel("alt+x")} onClick={() => void run(kind, params)}>
      <FileSpreadsheet size={16} /> Export to Excel
    </Button>
  );
}

export interface ExportChoice {
  kind: ExportKind;
  label: string;
  description: string;
  params?: Params;
}

export function ExportMenu({ choices, group }: { choices: ExportChoice[]; group: string }) {
  const can = useCan();
  const { busy, run } = useExport();
  const menu = useRef<MenuButtonHandle>(null);
  const allowed = choices.filter((c) => can(exportPermission(c.kind)));

  useShortcuts([{ keys: "alt+x", label: "Export to Excel", group, bar: true, disabled: !allowed.length, run: () => menu.current?.open() }]);

  if (!allowed.length) return null;
  return (
    <MenuButton
      ref={menu}
      loading={busy}
      label={
        <>
          <FileSpreadsheet size={16} /> Export to Excel
        </>
      }
      items={allowed.map((c) => ({ key: c.label, label: c.label, description: c.description, run: () => void run(c.kind, c.params) }))}
    />
  );
}
