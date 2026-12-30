/** The letterpad: an order written by hand, on as many ruled pages as it takes. */
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Eraser, FilePlus2, Trash2, Undo2 } from "lucide-react";
import { INK_PAGES, hasInk, type InkPage } from "@hetal/core";
import { Button, IconButton, Modal } from "@hetal/ui";
import { InkPad } from "./Ink";

const BLANK: InkPage = { w: 1, h: 1, strokes: [] };

export function Letterpad({
  open,
  pages,
  onPages,
  onSave,
  saving,
  onClose,
}: {
  open: boolean;
  pages: InkPage[];
  onPages: (pages: InkPage[]) => void;
  /** Keep the page as an order by itself. Left out once details have been typed: saving the order takes the page along. */
  onSave?: () => void;
  saving?: boolean;
  onClose: () => void;
}) {
  const list = pages.length ? pages : [BLANK];
  const [at, setAt] = useState(0);
  const [eraser, setEraser] = useState(false);
  const [history, setHistory] = useState<{ at: number; page: InkPage }[]>([]);
  const index = Math.min(at, list.length - 1);
  const page = list[index]!;

  const put = (where: number, next: InkPage) => onPages(list.map((p, i) => (i === where ? next : p)));
  const change = (next: InkPage) => {
    setHistory((h) => [...h.slice(-99), { at: index, page }]);
    put(index, next);
  };
  const undo = () => {
    const last = history.at(-1);
    if (!last || last.at >= list.length) return;
    setHistory((h) => h.slice(0, -1));
    setAt(last.at);
    put(last.at, last.page);
  };
  const addPage = () => {
    onPages([...list, BLANK]);
    setAt(list.length);
    setEraser(false);
  };

  // Page shortcuts are off while a dialog is open, so the pad listens for its own.
  const keys = useRef((_: KeyboardEvent) => {});
  keys.current = (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key !== "z" && key !== "s") return;
    e.preventDefault();
    if (key === "z") undo();
    else if (onSave && hasInk(pages) && !saving) onSave();
  };
  useEffect(() => {
    if (!open) return;
    const listen = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="full"
      title="Write the order"
      footer={
        onSave ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Fill in the details
            </Button>
            <Button disabled={saving || !hasInk(pages)} onClick={onSave}>
              {saving ? "Saving…" : "Save written order"}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Done</Button>
        )
      }
    >
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <Button size="sm" variant="secondary" disabled={!history.length} onClick={undo}>
          <Undo2 size={15} /> Undo
        </Button>
        <Button size="sm" variant={eraser ? "primary" : "secondary"} aria-pressed={eraser} onClick={() => setEraser((on) => !on)}>
          <Eraser size={15} /> Eraser
        </Button>
        <Button size="sm" variant="ghost" disabled={!page.strokes.length} onClick={() => change({ ...page, strokes: [] })}>
          <Trash2 size={15} /> Clear
        </Button>
        <div className="ml-auto flex items-center gap-1">
          {list.length > 1 ? (
            <>
              <IconButton icon={<ChevronLeft size={16} />} label="Previous page" variant="ghost" size="sm" disabled={index === 0} onClick={() => setAt(index - 1)} />
              <span className="text-sm text-slate-600 tabular-nums">
                {index + 1} / {list.length}
              </span>
              <IconButton icon={<ChevronRight size={16} />} label="Next page" variant="ghost" size="sm" disabled={index === list.length - 1} onClick={() => setAt(index + 1)} />
            </>
          ) : null}
          <Button size="sm" variant="ghost" disabled={list.length >= INK_PAGES || !page.strokes.length} onClick={addPage}>
            <FilePlus2 size={15} /> New page
          </Button>
        </div>
      </div>
      <div className="h-[64dvh] overflow-hidden rounded-card border border-border-control bg-white max-sm:h-[58dvh]">
        <InkPad key={index} page={page} eraser={eraser} onChange={change} />
      </div>
    </Modal>
  );
}
