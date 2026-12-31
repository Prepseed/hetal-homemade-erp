/**
 * The bill as it stands: whose it is, what is on it and what it comes to. Everything about a line is changed on the line:
 * Alt+↑ ↓ reaches it, then ↑ ↓ change how many, ← → the pack, Delete removes it and Enter goes back to finding items. A
 * line can be given a price of its own, or given free; the whole bill can be free too.
 */
import { useState, type KeyboardEvent } from "react";
import { Minus, Plus, Trash2, UserRound } from "lucide-react";
import { bookedListPrice, formatMoney, formatWeight, packsOf, type Catalogue, type LineIssue, type OrderLine, type PosCustomer, type PricedLine } from "@hetal/core";
import { Button, Card, Checkbox, IconButton, Kbd, StatusBadge, cn, keyLabel } from "@hetal/ui";
import { BY_HAND_KEYS, CouponBox, FreeReason, OwnPriceBox } from "./byHand";
import { parseWeight } from "./counterState";
import { stepSize } from "./packSizes";

const key = (keys: string) => <Kbd className="pointer-coarse:hidden">{keyLabel(keys)}</Kbd>;
const LINK = "font-semibold text-brand-700 hover:underline pointer-coarse:min-h-11";

export function BillPanel({
  customer,
  waiting,
  lines,
  total,
  saved,
  issues,
  warnings,
  busy,
  onCustomer,
  onChange,
  onRemove,
  onEdit,
  onPay,
  onHold,
  onNew,
  onDone,
  coupon,
  reason,
  onCoupon,
  onReason,
  onFreeAll,
  catalogue,
}: {
  /** Its running coupons are offered. */
  catalogue: Catalogue;
  customer: PosCustomer | null;
  /** A copy of it is also waiting on the server. */
  waiting: boolean;
  lines: PricedLine[];
  total: number;
  /** Taken off by offers. */
  saved: number;
  issues: LineIssue[];
  /** What a line would take from stock that is set aside or not there, by line id. */
  warnings: Map<string, string[]>;
  busy: boolean;
  onCustomer: () => void;
  onChange: (id: string, patch: Partial<OrderLine>) => void;
  onRemove: (id: string) => void;
  /** A box whose contents are to be changed. */
  onEdit: (line: OrderLine) => void;
  onPay: () => void;
  onHold: () => void;
  onNew: () => void;
  /** Back to finding items. */
  onDone: () => void;
  coupon: string;
  /** Why something is given free. */
  reason: string;
  onCoupon: (code: string) => void;
  onReason: (text: string) => void;
  /** Every line free, or every line charged again. */
  onFreeAll: (free: boolean) => void;
}) {
  const freeLines = lines.filter((l) => l.complimentary).length;
  const whole = issues.find((i) => i.line < 0)?.message;
  return (
    // Beside the items it is no taller than the window: the lines scroll, and the buttons under them stay in sight.
    <Card padded={false} className="min-w-0 overflow-hidden lg:flex lg:max-h-[calc(100dvh-7.5rem)] lg:flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <UserRound size={18} aria-hidden="true" className="shrink-0 text-slate-500" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 font-semibold">
            <span className="truncate">{customer?.name ?? "Walk-in customer"}</span>
            {waiting ? <StatusBadge tone="info">Waiting bill</StatusBadge> : null}
          </p>
          {customer ? (
            <p className="truncate text-xs text-slate-500 tabular-nums">{[customer.phone, customer.companyName, customer.gstin].filter(Boolean).join(" · ")}</p>
          ) : null}
        </div>
        <Button size="sm" variant="secondary" onClick={onCustomer}>
          Customer {key("alt+n")}
        </Button>
      </div>

      {lines.length === 0 ? (
        <p className="px-3 py-8 text-center text-sm text-slate-500">Nothing on the bill yet. Type an item’s name, then Enter.</p>
      ) : (
        <div className="overflow-x-auto lg:min-h-28 lg:flex-1 lg:overflow-y-auto">
          <table className="table-quiet">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr>
                <th>Item</th>
                <th className="!text-center">Qty</th>
                <th className="!text-right">Amount</th>
                <th className="max-sm:hidden">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <BillRow
                  key={line.id}
                  line={line}
                  packs={packsOfLine(catalogue, line)}
                  sizes={catalogue.packSizes ?? []}
                  issue={issues.find((issue) => issue.line === i)?.message}
                  warnings={warnings.get(line.id) ?? []}
                  onChange={(patch) => onChange(line.id, patch)}
                  onRemove={() => onRemove(line.id)}
                  onEdit={() => onEdit(line)}
                  onDone={onDone}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-2 border-t border-border p-3">
        {whole && lines.length ? <p className="text-xs font-semibold text-status-error-fg">{whole}</p> : null}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-sm text-slate-600">
            {lines.length} {lines.length === 1 ? "line" : "lines"}
            {saved > 0 ? <span className="text-status-success-fg"> · offers saved {formatMoney(saved)}</span> : null}
            {freeLines ? <span className="text-status-warning-fg"> · {freeLines === lines.length ? "all complimentary" : `${freeLines} complimentary`}</span> : null}
          </p>
          <p className="ml-auto text-2xl font-bold tabular-nums" aria-live="polite">
            {formatMoney(total)}
          </p>
        </div>
        {lines.length ? (
          <>
            <CouponBox coupon={coupon} lines={lines} catalogue={catalogue} onChange={onCoupon} />
            <div className="flex flex-wrap items-center gap-2">
              <Checkbox data-free-all label="Whole bill complimentary" checked={freeLines === lines.length} onChange={(e) => onFreeAll(e.target.checked)} />
              {key(BY_HAND_KEYS.allFree)}
            </div>
            {freeLines ? <FreeReason value={reason} onChange={onReason} onDone={onPay} /> : null}
            <p className="text-xs text-slate-500 pointer-coarse:hidden">
              {key("alt+arrowup")} to a line: <Kbd>↑↓</Kbd> how many · <Kbd>←→</Kbd> pack · <Kbd>Del</Kbd> remove · {key(BY_HAND_KEYS.price)} price · {key(BY_HAND_KEYS.free)} free
            </p>
          </>
        ) : null}
        <Button size="lg" className="w-full" disabled={!lines.length || busy} onClick={onPay}>
          {lines.length && freeLines === lines.length ? "Give free" : "Take payment"} {key("ctrl+enter")}
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={!lines.length || busy} onClick={onHold}>
            Hold bill {key("ctrl+s")}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onNew}>
            New bill {key("alt+x")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** A held bill may name an item since taken off sale: there is nothing to change it to. */
function packsOfLine(catalogue: Catalogue, line: PricedLine): ReturnType<typeof packsOf> {
  const product = line.kind === "single" ? catalogue.products.find((p) => p.id === line.productId) : undefined;
  return product ? packsOf(product) : [];
}

function BillRow({
  line,
  packs,
  sizes,
  issue,
  warnings,
  onChange,
  onRemove,
  onEdit,
  onDone,
}: {
  line: PricedLine;
  /** What it may be changed to with ← →; none for a box or a weighed amount. */
  packs: ReturnType<typeof packsOf>;
  sizes: readonly number[];
  issue: string | undefined;
  warnings: string[];
  onChange: (patch: Partial<OrderLine>) => void;
  onRemove: () => void;
  onEdit: () => void;
  onDone: () => void;
}) {
  const [noting, setNoting] = useState(false);
  const [pricing, setPricing] = useState(false);
  const list = bookedListPrice(line);
  const free = Boolean(line.complimentary);
  const boxed = line.kind === "special" || line.kind === "mixed";
  const noted = noting || Boolean(line.note);
  // A price typed for one pack is not the price of another.
  const toPack =
    packs.length > 1 && line.packGrams !== null
      ? (step: 1 | -1) => onChange({ packGrams: packs[(packs.indexOf(line.packGrams!) + step + packs.length) % packs.length]!, ownPricePaise: null })
      : undefined;
  return (
    <tr data-bill-line={line.id} className="align-top">
      <td className="min-w-24 sm:min-w-28">
        <p className="font-medium">{line.title}</p>
        {line.kind !== "loose" && line.detail ? <p className="text-xs text-slate-500">{line.detail}</p> : null}
        {line.offerName ? (
          <p className="text-xs text-status-success-fg">
            {line.offerName}: {formatMoney(line.unitPricePaise)}, was {formatMoney(bookedListPrice(line))}
          </p>
        ) : null}
        {line.kind === "loose" ? <WeightBox grams={line.grams ?? 0} sizes={sizes} label={line.title} onChange={(grams) => onChange({ grams })} onDone={onDone} /> : null}
        {free ? <StatusBadge tone="warning">Complimentary</StatusBadge> : null}
        {!free && (pricing || line.ownPricePaise) ? (
          <OwnPriceBox
            className="mt-1"
            paise={line.ownPricePaise}
            listPaise={list}
            label={line.title}
            autoFocus={pricing}
            onChange={(ownPricePaise) => onChange({ ownPricePaise })}
            onDone={onDone}
            onBlur={() => setPricing(false)}
          />
        ) : null}
        {noted ? (
          <input
            className="input mt-1 w-full text-xs"
            aria-label={`Note for ${line.title}`}
            placeholder="Note for this item"
            maxLength={500}
            autoFocus={noting}
            value={line.note}
            onChange={(e) => onChange({ note: e.target.value })}
            onBlur={() => setNoting(false)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              onDone();
            }}
          />
        ) : null}
        <p className="flex flex-wrap gap-x-3 text-xs">
          {boxed ? (
            <button type="button" className={LINK} onClick={onEdit}>
              Change contents
            </button>
          ) : null}
          {noted ? null : (
            <button type="button" className={LINK} onClick={() => setNoting(true)}>
              Add note
            </button>
          )}
          {free ? null : (
            <button
              type="button"
              data-own-open
              className={LINK}
              onClick={(e) => {
                const box = e.currentTarget.closest("tr")?.querySelector<HTMLInputElement>("input[data-own-price]");
                if (box) box.focus();
                else setPricing(true);
              }}
            >
              Own price
            </button>
          )}
          <button type="button" data-free className={LINK} onClick={() => onChange(free ? { complimentary: false } : { complimentary: true, ownPricePaise: null })}>
            {free ? "Charge for it" : "Give free"}
          </button>
          {/* A phone has no room for a column of its own. */}
          <button type="button" className={cn(LINK, "sm:hidden")} onClick={onRemove}>
            Remove
          </button>
        </p>
        {issue ? <p className="text-xs font-semibold text-status-error-fg">{issue}</p> : null}
        {warnings.map((text) => (
          <p key={text} className="text-xs font-semibold text-status-warning-fg">
            {text}
          </p>
        ))}
      </td>
      <td className="text-center whitespace-nowrap max-sm:!px-1">
        <QtyBox value={line.boxes} label={line.title} onChange={(boxes) => onChange({ boxes })} onPack={toPack} onRemove={onRemove} onDone={onDone} />
      </td>
      <td className="text-right whitespace-nowrap tabular-nums">
        {list !== line.unitPricePaise ? <s className="block text-xs text-slate-500">{formatMoney(list * line.boxes)}</s> : null}
        <span className="font-semibold">{free ? "Free" : formatMoney(line.unitPricePaise * line.boxes)}</span>
        {!free && line.boxes > 1 ? <span className="block text-xs text-slate-500">{formatMoney(line.unitPricePaise)} each</span> : null}
      </td>
      <td className="w-px max-sm:hidden">
        <IconButton label={`Remove ${line.title}`} size="sm" tabIndex={-1} icon={<Trash2 size={15} />} onClick={onRemove} />
      </td>
    </tr>
  );
}

/** Its own stepper: with Alt the arrows belong to the screen (moving between lines), so they are left alone here. */
function QtyBox({ value, label, onChange, onPack, onRemove, onDone }: { value: number; label: string; onChange: (value: number) => void; onPack?: (step: 1 | -1) => void; onRemove: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const set = (next: number) => {
    setTyped(null);
    onChange(Math.max(1, Math.min(5000, next)));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const up = { ArrowUp: 1, ArrowDown: -1, "+": 1, "-": -1 }[event.key];
    const side = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key as "ArrowRight" | "ArrowLeft"];
    // Still selected afterwards, so a number typed next replaces it.
    const input = event.currentTarget;
    const reselect = () => setTimeout(() => input.select(), 0);
    if (up) {
      event.preventDefault();
      set(value + up);
      reselect();
    } else if (side && onPack) {
      event.preventDefault();
      onPack(side);
      reselect();
    } else if (event.key === "Delete") {
      event.preventDefault();
      onRemove();
    } else if (event.key === "Enter") {
      event.preventDefault();
      setTyped(null);
      onDone();
    }
  };
  const step = "flex size-7 shrink-0 items-center justify-center rounded-md border border-border-control bg-surface hover:bg-brand-100 disabled:opacity-40 pointer-coarse:size-9";
  return (
    <span className="inline-flex items-center gap-0.5 sm:gap-1">
      <button type="button" tabIndex={-1} aria-label={`One fewer of ${label}`} className={step} disabled={value <= 1} onClick={() => set(value - 1)}>
        <Minus size={14} />
      </button>
      <input
        data-qty
        className="input w-10 !px-1 text-center font-semibold tabular-nums sm:w-12"
        inputMode="numeric"
        aria-label={`How many of ${label}`}
        value={typed ?? String(value)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "");
          setTyped(digits);
          if (Number(digits) >= 1) onChange(Math.min(5000, Number(digits)));
        }}
        onBlur={() => setTyped(null)}
        onKeyDown={onKeyDown}
      />
      <button type="button" tabIndex={-1} aria-label={`One more of ${label}`} className={step} onClick={() => set(value + 1)}>
        <Plus size={14} />
      </button>
    </span>
  );
}

/** A weighed amount that was not what the scale said after all. */
function WeightBox({ grams, sizes, label, onChange, onDone }: { grams: number; sizes: readonly number[]; label: string; onChange: (grams: number) => void; onDone: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  // Kilos only where they lose nothing: 1255 g must not read as 1.26 kg.
  const shown = grams % 10 === 0 ? formatWeight(grams) : `${grams} g`;
  return (
    <label className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
      Loose
      <input
        className="input w-24 text-xs font-semibold tabular-nums"
        aria-label={`Weight of ${label}`}
        value={typed ?? shown}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setTyped(e.target.value);
          const next = parseWeight(e.target.value);
          if (next) onChange(next);
        }}
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            setTyped(null);
            const next = stepSize(sizes, grams, e.key === "ArrowUp");
            if (next) onChange(next);
          } else if (e.key === "Enter") {
            e.preventDefault();
            setTyped(null);
            onDone();
          }
        }}
      />
    </label>
  );
}
