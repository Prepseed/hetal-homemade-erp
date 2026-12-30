/** Photos and documents of an order: dragged on or chosen, sent straight to storage, then kept with the order. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, FileText, Trash2 } from "lucide-react";
import { FILE_ACCEPT, FILE_MAX_BYTES, ORDER_FILES_MAX, fileExtension, fileTypeOf, formatDateTime, isPicture, type FileUpload, type OrderFile } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Card, CardHeader, FileDrop, IconButton, Notice, useConfirm, useToast } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { keepWithOrder, sendToStorage } from "./upload";

/** Uploaded, and waiting for the order to be saved. */
export interface PendingFile {
  upload: string;
  name: string;
  size: number;
}

const sizeLabel = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const HINT = `Photos, PDF, Word or Excel, up to ${FILE_MAX_BYTES / 1024 / 1024} MB each`;

function useUploads() {
  const { client } = useApp();
  const [sending, setSending] = useState<{ id: number; name: string; progress: number }[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const next = useRef(0);

  /** Every file is tried; what would not go is said, by name. */
  const send = async (files: File[], room: number): Promise<PendingFile[]> => {
    const refused: string[] = [];
    const fine = files.filter((file) => {
      const why = !fileTypeOf(file.name) ? "this kind of file cannot be added" : !file.size ? "it is empty" : file.size > FILE_MAX_BYTES ? `it is over ${FILE_MAX_BYTES / 1024 / 1024} MB` : "";
      if (why) refused.push(`${file.name}: ${why}`);
      return !why;
    });
    if (fine.length > room) refused.push(`An order takes up to ${ORDER_FILES_MAX} files`);
    setProblems(refused);
    const sent = await Promise.all(
      fine.slice(0, Math.max(0, room)).map(async (file) => {
        const id = next.current++;
        const name = file.name.length > 160 ? `${file.name.slice(0, 150)}.${fileExtension(file.name)}` : file.name;
        setSending((list) => [...list, { id, name, progress: 0 }]);
        try {
          const target = await client.post<FileUpload>("/api/uploads/file", { name });
          await sendToStorage(target, file, (progress) => setSending((list) => list.map((s) => (s.id === id ? { ...s, progress } : s))));
          return { upload: target.upload, name, size: file.size };
        } catch (err) {
          setProblems((list) => [...list, `${name}: ${errorMessage(err)}`]);
          return null;
        } finally {
          setSending((list) => list.filter((s) => s.id !== id));
        }
      }),
    );
    return sent.filter((file): file is PendingFile => file !== null);
  };
  return { sending, problems, send };
}

function Row({ picture, name, detail, children }: { picture?: string; name: string; detail: string; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 py-1.5">
      {picture ? (
        <img src={picture} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-slate-500">
          <FileText size={18} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={name}>
          {name}
        </span>
        <span className="block text-xs text-slate-500">{detail}</span>
      </span>
      {children}
    </li>
  );
}

function Progress({ sending, problems }: { sending: { id: number; name: string; progress: number }[]; problems: string[] }) {
  return (
    <>
      {sending.length ? (
        <ul role="status" className="mt-1">
          {sending.map((s) => (
            <Row key={s.id} name={s.name} detail={`Uploading… ${s.progress}%`} />
          ))}
        </ul>
      ) : null}
      {problems.length ? (
        <Notice tone="error" className="mt-2">
          {problems.map((p) => (
            <span key={p} className="block">
              {p}
            </span>
          ))}
        </Notice>
      ) : null}
    </>
  );
}

/** On a new order: uploaded at once, kept with the order when it is saved. */
export function NewOrderFiles({ files, onAdd, onRemove, onBusy }: { files: PendingFile[]; onAdd: (files: PendingFile[]) => void; onRemove: (upload: string) => void; onBusy: (busy: boolean) => void }) {
  const { sending, problems, send } = useUploads();
  useEffect(() => onBusy(sending.length > 0), [sending.length > 0]);
  return (
    <Card>
      <h2 className="mb-1.5 text-sm font-medium text-slate-700">
        Photos and files <span className="font-normal text-slate-500">(optional)</span>
      </h2>
      <FileDrop anywhere multiple accept={FILE_ACCEPT} label="Drag photos or documents here, or press to choose" hint={HINT} onFiles={(chosen) => void send(chosen, ORDER_FILES_MAX - files.length - sending.length).then(onAdd)} />
      {files.length ? (
        <ul className="mt-1 divide-y divide-border">
          {files.map((f) => (
            <Row key={f.upload} name={f.name} detail={sizeLabel(f.size)}>
              <IconButton label={`Remove ${f.name}`} icon={<Trash2 size={16} />} onClick={() => onRemove(f.upload)} />
            </Row>
          ))}
        </ul>
      ) : null}
      <Progress sending={sending} problems={problems} />
    </Card>
  );
}

/** On an order's page: what is kept with it, to look at, save, add to and remove. */
export function OrderFilesCard({ orderRef, canEdit }: { orderRef: string; canEdit: boolean }) {
  const { client, platform } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const { sending, problems, send } = useUploads();
  const query = useQuery(() => client.get<OrderFile[]>(`/api/orders/${orderRef}/files`), [orderRef], ["orders"]);
  const files = query.data ?? [];

  const add = async (chosen: File[]) => {
    const sent = await send(chosen, ORDER_FILES_MAX - files.length - sending.length);
    if (!sent.length) return;
    try {
      query.set(await keepWithOrder(client, orderRef, sent.map((f) => f.upload)));
      toast.success(sent.length === 1 ? `${sent[0]!.name} added` : `${sent.length} files added`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const remove = async (file: OrderFile) => {
    if (!(await confirm({ title: "Remove this file?", message: file.name, confirmLabel: "Remove", tone: "danger" }))) return;
    try {
      query.set(await client.delete<OrderFile[]>(`/api/orders/${orderRef}/files/${file.id}`));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (!canEdit && !files.length && !query.error) return null;
  return (
    <Card>
      <CardHeader title="Photos and files" />
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {files.length ? (
        <ul className="mb-2 divide-y divide-border">
          {files.map((f) => (
            <Row key={f.id} picture={isPicture(f.contentType) ? f.url : undefined} name={f.name} detail={`${sizeLabel(f.size)} · ${f.addedBy} · ${formatDateTime(f.at)}`}>
              {platform.download ? (
                <IconButton label={`Download ${f.name}`} icon={<Download size={16} />} onClick={() => platform.download!(f.url)} />
              ) : (
                <a href={f.url} download target="_blank" rel="noreferrer" aria-label={`Download ${f.name}`} title="Download" className="inline-flex size-9 items-center justify-center rounded-control text-slate-600 hover:bg-slate-100">
                  <Download size={16} />
                </a>
              )}
              {canEdit ? <IconButton label={`Remove ${f.name}`} icon={<Trash2 size={16} />} onClick={() => void remove(f)} /> : null}
            </Row>
          ))}
        </ul>
      ) : null}
      {canEdit ? <FileDrop anywhere multiple accept={FILE_ACCEPT} label="Drag photos or documents here, or press to choose" hint={HINT} onFiles={(chosen) => void add(chosen)} /> : null}
      <Progress sending={sending} problems={problems} />
    </Card>
  );
}
