/** Automatic replies the team writes, the messages that need a person, and the order-form link. */
import { useState, type CSSProperties, type FormEvent } from "react";
import { Copy, MessageCircle, Plus, SearchX } from "lucide-react";
import { formatDateTime, type Enquiry, type Reply, type SitePage } from "@hetal/core";
import { errorMessage } from "@hetal/core/client";
import { Button, Card, CardHeader, Checkbox, EmptyState, Field, FileDrop, Input, Notice, StatusBadge, Tabs, Textarea, useToast, useShortcuts, PhoneInput } from "@hetal/ui";
import { useApp, useQuery } from "../context";
import { RecordModal } from "../parts/RecordModal";
import { LoadError, Loading, Page } from "../parts/shared";

type ReplyForm = Omit<Reply, "id"> & { id?: string };
const newReply: ReplyForm = { title: "", keywords: [], body: "", photoKeys: [], photoUrls: [], offerOrderLink: false, needsStaff: false, isActive: true, sortOrder: 50 };

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });

export function WhatsAppScreen() {
  const { client } = useApp();
  const [tab, setTab] = useState("inbox");
  return (
    <Page title="WhatsApp" description="Replies go out through Interakt. Customers can reach a person at any time by writing STAFF.">
      <Tabs
        tabs={[
          { key: "inbox", label: "Inbox" },
          { key: "replies", label: "Automatic replies" },
          { key: "try", label: "Try a message" },
          { key: "link", label: "Send order form" },
          { key: "pages", label: "Website pages" },
        ]}
        value={tab}
        onChange={setTab}
        label="WhatsApp"
      />
      {/* Keyed by the tab, so each one arrives rather than snapping into place. */}
      <div key={tab} className="mt-4">
        {tab === "inbox" ? <Inbox client={client} /> : tab === "replies" ? <Replies /> : tab === "try" ? <TryIt /> : tab === "pages" ? <WebsitePages /> : <SendLink />}
      </div>
    </Page>
  );
}

function Inbox({ client }: { client: ReturnType<typeof useApp>["client"] }) {
  const query = useQuery(() => client.get<Enquiry[]>("/api/whatsapp/inbox"), [], ["inbox"]);
  if (query.error) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  if (!query.data.length) return <EmptyState className="panel" icon={MessageCircle} title="No messages yet" description="They appear here once the Interakt webhook is connected." />;
  return (
    <div className="space-y-3">
      {query.data.map((m, i) => (
        <Card key={m.id} className="row-enter" style={{ "--i": Math.min(i, 6) } as CSSProperties}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60 break-words">
              <p className="text-sm font-semibold">
                {m.name || "Customer"} · {m.phone} <span className="font-normal text-slate-500">· {formatDateTime(m.at)}</span>
              </p>
              <p className="mt-1 text-sm">“{m.text}”</p>
              <p className="mt-1 line-clamp-2 text-xs text-slate-500">Replied: {m.reply}</p>
            </div>
            {m.handledBy ? (
              <StatusBadge tone="success">Handled by {m.handledBy}</StatusBadge>
            ) : m.needsStaff ? (
              <Button size="sm" onClick={() => void client.patch(`/api/whatsapp/inbox/${m.id}`, {}).then(query.reload)}>
                Mark handled
              </Button>
            ) : (
              <StatusBadge tone="neutral">Answered automatically</StatusBadge>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

function Replies() {
  const { client } = useApp();
  const toast = useToast();
  const [editing, setEditing] = useState<ReplyForm | null>(null);
  const query = useQuery(() => client.get<Reply[]>("/api/whatsapp/replies"), [], ["inbox"]);

  const [uploading, setUploading] = useState(false);
  const upload = async (files: File[], values: ReplyForm, set: (p: Partial<ReplyForm>) => void) => {
    setUploading(true);
    // Gathered and set once, so several dropped together do not overwrite one another.
    const added: { key: string; url: string }[] = [];
    for (const file of files) {
      try {
        added.push(await client.post<{ key: string; url: string }>("/api/whatsapp/photos", { fileName: file.name, contentType: file.type, base64: await toBase64(file) }));
      } catch (err) {
        toast.error(`${file.name}: ${errorMessage(err)}`);
      }
    }
    if (added.length) set({ photoKeys: [...values.photoKeys, ...added.map((p) => p.key)], photoUrls: [...values.photoUrls, ...added.map((p) => p.url)] });
    setUploading(false);
  };

  useShortcuts([{ keys: "alt+a", label: "Add reply", group: "Replies", bar: true, run: () => setEditing(newReply) }]);

  if (query.error) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  return (
    <>
      <Button className="mb-4" onClick={() => setEditing(newReply)}>
        <Plus size={16} /> Add reply
      </Button>
      <div className="grid gap-3 md:grid-cols-2">
        {query.data.map((r, i) => (
          <Card key={r.id} className="row-enter" style={{ "--i": Math.min(i, 6) } as CSSProperties}>
            <CardHeader
              title={r.title}
              description={`When the message contains: ${r.keywords.join(", ")}`}
              action={
                <Button size="sm" variant="secondary" onClick={() => setEditing(r)}>
                  Edit
                </Button>
              }
            />
            <p className="text-sm break-words whitespace-pre-line">{r.body}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {r.isActive ? null : <StatusBadge tone="neutral">Off</StatusBadge>}
              {r.needsStaff ? <StatusBadge tone="warning">Staff follows up</StatusBadge> : null}
              {r.offerOrderLink ? <StatusBadge tone="info">Sends order form</StatusBadge> : null}
              {r.photoUrls.map((url) => (
                <img key={url} src={url} alt="" className="size-12 rounded-lg object-cover" />
              ))}
            </div>
          </Card>
        ))}
      </div>
      {editing ? (
        <RecordModal
          title={editing.id ? editing.title : "New reply"}
          initial={editing}
          onClose={() => setEditing(null)}
          blocked={uploading ? "Uploading photo…" : undefined}
          save={async ({ id, photoUrls: _urls, ...body }) => {
            await (id ? client.patch(`/api/whatsapp/replies/${id}`, body) : client.post("/api/whatsapp/replies", body));
            query.reload();
          }}
        >
          {(v, set, errors) => (
            <>
              <Field label="Name" htmlFor="r-title" error={errors.title}>
                <Input id="r-title" autoFocus value={v.title} onChange={(e) => set({ title: e.target.value })} />
              </Field>
              <Field label="Words that trigger it (comma separated)" htmlFor="r-keys">
                <Input id="r-keys" defaultValue={v.keywords.join(", ")} onChange={(e) => set({ keywords: e.target.value.split(",").map((k) => k.trim()).filter(Boolean) })} />
              </Field>
              <Field label="Reply" htmlFor="r-body" error={errors.body}>
                <Textarea id="r-body" rows={5} value={v.body} onChange={(e) => set({ body: e.target.value })} />
              </Field>
              <Field label="Photos (boxes and hampers)" htmlFor="r-photo">
                <FileDrop id="r-photo" anywhere multiple accept="image/jpeg,image/png,image/webp" disabled={uploading} label={uploading ? "Uploading…" : "Drag photos here, or press to choose"} hint="JPG, PNG or WebP, under 4 MB each" onFiles={(files) => void upload(files, v, set)} />
                <div className="mt-2 flex flex-wrap gap-2">
                  {v.photoKeys.map((key, i) => (
                    <button key={key} type="button" title="Remove photo" onClick={() => set({ photoKeys: v.photoKeys.filter((k) => k !== key), photoUrls: v.photoUrls.filter((_, n) => n !== i) })}>
                      <img src={v.photoUrls[i]} alt={`Photo ${i + 1}`} className="size-16 rounded-lg border border-border object-cover" />
                    </button>
                  ))}
                </div>
              </Field>
              <div className="flex flex-wrap gap-3">
                <Checkbox label="Include an order form link" checked={v.offerOrderLink} onChange={(e) => set({ offerOrderLink: e.target.checked })} />
                <Checkbox label="A person must follow up" checked={v.needsStaff} onChange={(e) => set({ needsStaff: e.target.checked })} />
                <Checkbox label="Switched on" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
              </div>
            </>
          )}
        </RecordModal>
      ) : null}
    </>
  );
}

function TryIt() {
  const { client } = useApp();
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<{ reply: string; needsStaff: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setAnswer(await client.post("/api/whatsapp/preview", { phone: "9999999999", text }));
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Card className="max-w-detail">
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={run}>
        <Input autoFocus aria-label="Customer message" placeholder='e.g. "Send menu" or "Available today?"' value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" disabled={!text.trim()}>
          Preview reply
        </Button>
      </form>
      {error ? (
        <Notice tone="error" className="mt-3">
          {error}
        </Notice>
      ) : null}
      {answer ? (
        <div className="rise-in mt-4 max-w-lg rounded-2xl rounded-tl-none bg-status-success-bg/60 p-3 text-sm whitespace-pre-line">
          {answer.reply}
          {answer.needsStaff ? <p className="mt-2 text-xs font-semibold">→ goes to the inbox for a person</p> : null}
        </div>
      ) : null}
      <p className="mt-3 text-xs text-slate-500">Nothing is sent or stored.</p>
    </Card>
  );
}

function SendLink() {
  const { client } = useApp();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setUrl((await client.post<{ url: string }>("/api/whatsapp/link", { phone, name })).url);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Card className="max-w-detail">
      <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={create}>
        <Field label="Mobile number" htmlFor="l-phone">
          <PhoneInput id="l-phone" autoFocus value={phone} onChange={setPhone} />
        </Field>
        <Field label="Name" htmlFor="l-name" optional>
          <Input id="l-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Button type="submit">Create link</Button>
      </form>
      {error ? (
        <Notice tone="error" className="mt-3">
          {error}
        </Notice>
      ) : null}
      {url ? (
        <div className="rise-in mt-4 flex items-center gap-2 rounded-lg bg-surface-sunken p-3 text-sm">
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{url}</span>
          <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Link copied"))}>
            <Copy size={14} /> Copy
          </Button>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-slate-500">The link works for 3 days and for one order. It arrives here as a draft to review.</p>
    </Card>
  );
}

const KINDS: Record<SitePage["kind"], string> = { page: "Page", policy: "Policy", article: "Article" };

/** The shop website's own words, to look up an answer and copy it into a reply. */
function WebsitePages() {
  const { client } = useApp();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [slug, setSlug] = useState("");
  const query = useQuery(() => client.get<SitePage[]>("/api/site-pages"), []);

  if (query.error) return <LoadError message={query.error} onRetry={query.reload} />;
  if (!query.data) return <Loading />;
  const words = search.trim().toLowerCase();
  const found = query.data.filter((p) => !words || `${p.title} ${p.body}`.toLowerCase().includes(words));
  const page = found.find((p) => p.slug === slug) ?? found[0];

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  };

  return (
    <div className="grid gap-3 md:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="space-y-2">
        <Input type="search" aria-label="Search the website pages" placeholder="Search, e.g. delivery" value={search} onChange={(e) => setSearch(e.target.value)} />
        {/* Stacked on a phone, so the list is kept short enough for the page under it to show. */}
        <ul className="panel max-h-[35dvh] overflow-y-auto md:max-h-[60vh]">
          {found.map((p) => (
            <li key={p.slug} className="border-b border-border last:border-0">
              <button type="button" aria-current={p === page || undefined} onClick={() => setSlug(p.slug)} className="block w-full px-3 py-2.5 text-left transition-colors hover:bg-slate-50 aria-[current=true]:bg-brand-50 aria-[current=true]:shadow-[inset_3px_0_0_var(--color-brand-600)]">
                <span className="block text-sm font-semibold">{p.title}</span>
                <span className="block text-xs text-slate-500">{KINDS[p.kind]}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {page ? (
        <Card>
          <CardHeader
            title={page.title}
            description={
              <a href={page.url} target="_blank" rel="noreferrer" className="underline">
                Open on the website
              </a>
            }
            action={
              <Button size="sm" variant="secondary" onClick={() => void copy(window.getSelection()?.toString() || page.body)}>
                <Copy size={14} /> Copy selection or all
              </Button>
            }
          />
          <p className="max-h-[60vh] overflow-y-auto text-sm break-words whitespace-pre-line select-text">{page.body}</p>
        </Card>
      ) : (
        <EmptyState className="panel" icon={SearchX} title="Nothing matches" description="Try another word." />
      )}
    </div>
  );
}
