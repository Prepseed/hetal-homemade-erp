"use client";

/** The one way files are added: drag them on, or press to choose. */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { cn } from "../lib/cn";

export interface FileDropProps {
  onFiles: (files: File[]) => void;
  /** As on a file input: ".pdf,.jpg" or "image/*". */
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** What the area says. */
  label: ReactNode;
  hint?: ReactNode;
  /** Take a file dropped anywhere on the page, not only on the area. For a page or dialog with one such area. */
  anywhere?: boolean;
  id?: string;
  className?: string;
}

const hasFiles = (types: readonly string[]) => types.includes("Files");

export function FileDrop({ onFiles, accept, multiple, disabled, label, hint, anywhere, id, className }: FileDropProps) {
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLButtonElement>(null);
  const [over, setOver] = useState(false);
  const take = useRef(onFiles);
  take.current = onFiles;
  const give = (list: FileList | undefined | null) => {
    const files = [...(list ?? [])];
    if (files.length && !disabled) take.current(multiple ? files : files.slice(0, 1));
  };
  const giveNow = useRef(give);
  giveNow.current = give;

  // A browser opens a dropped file in place of the page, losing what was typed. So a drop anywhere is caught: it is
  // taken when `anywhere` is set, and otherwise refused. `dragover` repeats while a file is held over the page, so
  // the highlight is kept alive by it and fades once it stops.
  useEffect(() => {
    if (!anywhere) return;
    let fade: ReturnType<typeof setTimeout> | undefined;
    // An open dialog owns the screen: only an area inside it listens then.
    const behind = () => {
      const dialog = document.querySelector('[aria-modal="true"]');
      return Boolean(dialog && !dialog.contains(area.current));
    };
    const overPage = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer || !hasFiles(event.dataTransfer.types) || behind()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setOver(true);
      clearTimeout(fade);
      fade = setTimeout(() => setOver(false), 150);
    };
    const dropOnPage = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer || !hasFiles(event.dataTransfer.types) || behind()) return;
      event.preventDefault();
      setOver(false);
      giveNow.current(event.dataTransfer.files);
    };
    window.addEventListener("dragover", overPage);
    window.addEventListener("drop", dropOnPage);
    return () => {
      clearTimeout(fade);
      window.removeEventListener("dragover", overPage);
      window.removeEventListener("drop", dropOnPage);
    };
  }, [anywhere]);

  const drag = (event: DragEvent) => {
    if (anywhere || disabled || !hasFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    setOver(true);
  };

  return (
    <>
      <button
        ref={area}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragEnter={drag}
        onDragOver={drag}
        onDragLeave={(event) => !anywhere && !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
        onDrop={(event) => {
          // With `anywhere`, the page's own listener takes it.
          if (anywhere) return;
          event.preventDefault();
          setOver(false);
          give(event.dataTransfer.files);
        }}
        className={cn(
          "flex w-full flex-col items-center justify-center gap-0.5 rounded-card border border-dashed border-border-control bg-surface-sunken px-3 py-3 text-center text-sm text-slate-600 hover:border-brand-600 disabled:opacity-50",
          over && "border-brand-600 bg-brand-100 text-slate-900",
          className,
        )}
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Upload size={15} />
          {over ? "Drop to add" : label}
        </span>
        {hint ? <span className="text-xs text-slate-500">{hint}</span> : null}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          give(event.target.files);
          // The same file can be chosen again after a failure.
          event.target.value = "";
        }}
      />
    </>
  );
}

/**
 * For the whole app: a file dropped where nothing takes it is refused instead of opening over the page. Returns the
 * clean-up.
 */
export function refuseStrayFiles(): () => void {
  const refuse = (event: globalThis.DragEvent) => {
    if (event.defaultPrevented || !event.dataTransfer || !hasFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  };
  // On the document, so it is asked before any window listener that takes files, which then has the last word.
  document.addEventListener("dragover", refuse);
  document.addEventListener("drop", refuse);
  return () => {
    document.removeEventListener("dragover", refuse);
    document.removeEventListener("drop", refuse);
  };
}
