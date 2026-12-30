/**
 * An item's picture: chosen or dropped here, sent by the browser straight to storage with a one-minute presigned POST,
 * and kept as its CloudFront address.
 */
import { useRef, useState, type DragEvent } from "react";
import { Download, ImagePlus, Trash2 } from "lucide-react";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, type PhotoUpload } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, cn } from "@hetal/ui";
import { useApp } from "../context";
import { sendToStorage } from "./upload";

export function PhotoField({ value, name, onChange, onBusy, error }: { value: string; name: string; onChange: (url: string) => void; onBusy: (busy: boolean) => void; error?: string }) {
  const { client, platform } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const busy = progress !== null;

  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    setProblem(null);
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) return setProblem("Choose a JPG, PNG or WebP picture");
    if (file.size > PHOTO_MAX_BYTES) return setProblem(`Choose a picture under ${PHOTO_MAX_BYTES / 1024 / 1024} MB`);
    setProgress(0);
    onBusy(true);
    try {
      const target = await client.post<PhotoUpload>("/api/uploads/photo", { contentType: file.type, name });
      await sendToStorage(target, file, setProgress);
      onChange(target.publicUrl);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setProgress(null);
      onBusy(false);
    }
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void upload(event.dataTransfer.files[0]);
  };

  return (
    <div className="flex w-28 shrink-0 flex-col items-center gap-1">
      <button
        type="button"
        aria-label={value ? "Change photo" : "Upload photo"}
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "relative flex size-28 items-center justify-center overflow-hidden rounded-card border border-dashed bg-surface-sunken text-slate-500 hover:border-brand-600",
          over ? "border-brand-600" : error || problem ? "border-red-600" : "border-border-control",
        )}
      >
        {value ? (
          <img src={value} alt={name} className="size-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs">
            <ImagePlus size={20} />
            Add photo
          </span>
        )}
        {busy ? (
          <span role="status" className="absolute inset-0 flex items-center justify-center bg-surface-raised/85 text-sm font-semibold tabular-nums text-slate-900">
            {progress}%
          </span>
        ) : null}
      </button>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(",")}
        className="hidden"
        onChange={(event) => {
          void upload(event.target.files?.[0]);
          // The same file can be chosen again after a failure.
          event.target.value = "";
        }}
      />
      {value && !busy ? (
        <div className="flex gap-1">
          {platform.download ? (
            <Button type="button" size="sm" variant="ghost" aria-label="Download photo" title="Download" onClick={() => platform.download!(value)}>
              <Download />
            </Button>
          ) : (
            <a href={value} download target="_blank" rel="noreferrer" aria-label="Download photo" title="Download" className="inline-flex items-center rounded-control px-3 py-1.5 text-slate-600 hover:bg-slate-100 pointer-coarse:min-h-11">
              <Download size={16} />
            </a>
          )}
          <Button type="button" size="sm" variant="ghost" aria-label="Remove photo" title="Remove" onClick={() => onChange("")}>
            <Trash2 />
          </Button>
        </div>
      ) : null}
      {problem || error ? (
        <p role="alert" className="text-center text-xs text-red-700">
          {problem ?? error}
        </p>
      ) : null}
    </div>
  );
}
