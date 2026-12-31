/**
 * What the staff may set by hand while billing or taking an order: their own price for a line, an item or the whole bill
 * given free (with the reason), and a coupon code. Used by the counter and the order form alike.
 */
import { useState, type KeyboardEvent } from "react";
import { bookedListPrice, formatMoney, offerApplies, type Catalogue, type Offer, type OrderDetail, type PricedLine } from "@hetal/core";
import { Combobox, Kbd, StatusBadge, cn, keyLabel } from "@hetal/ui";
import { useApp } from "../context";
import { FormDialog, moneyText, toPaise, useSave } from "./FormDialog";

/** Kept clear of the desktop app's menu letters (Alt+F, E, G, V, H) and of the screen keys. */
export const BY_HAND_KEYS = { price: "ctrl+e", free: "ctrl+shift+f", allFree: "ctrl+shift+b", coupon: "ctrl+shift+o" } as const;

const onEnter = (run: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  event.stopPropagation();
  run();
};

/** The two keys that act on the line the cursor is in, printed where the lines are. */
export function LineKeys() {
  return (
    <p className="text-xs text-slate-500 pointer-coarse:hidden">
      On the line in use: <Kbd>{keyLabel(BY_HAND_KEYS.price)}</Kbd> own price · <Kbd>{keyLabel(BY_HAND_KEYS.free)}</Kbd> give free
    </p>
  );
}

/** The price for one box or unit, typed in place of the shop's. Emptied, the shop's price is back. */
export function OwnPriceBox({
  paise,
  listPaise,
  label,
  className,
  autoFocus,
  onChange,
  onDone,
  onBlur,
}: {
  paise: number | null | undefined;
  listPaise: number;
  label: string;
  className?: string;
  autoFocus?: boolean;
  onChange: (paise: number | null) => void;
  onDone?: () => void;
  onBlur?: () => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label className={cn("flex items-center gap-1.5 text-xs text-slate-500", className)}>
      Own price ₹
      <input
        data-own-price
        className={cn("input w-24 text-right text-xs font-semibold tabular-nums", paise && "border-status-warning-fg")}
        inputMode="decimal"
        aria-label={`Own price for ${label}, each`}
        placeholder={listPaise ? String(listPaise / 100) : ""}
        autoFocus={autoFocus}
        value={typed ?? (paise ? String(paise / 100) : "")}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const next = moneyText(e.target.value);
          setTyped(next);
          onChange(toPaise(next) || null);
        }}
        onBlur={() => {
          setTyped(null);
          onBlur?.();
        }}
        onKeyDown={onDone ? onEnter(onDone) : undefined}
      />
      each
    </label>
  );
}

/** Opens the list of coupons; where one is already on, goes to its "Remove". */
export function openCoupons(root: ParentNode = document): void {
  const list = root.querySelector<HTMLElement>("[data-coupon-box] button");
  if (!list) return void root.querySelector<HTMLElement>("[data-coupon]")?.focus();
  list.focus();
  list.click();
}

const offOf = (offer: Offer) => (offer.kind === "percent" ? `${offer.value}% off` : `${formatMoney(offer.value)} off each`);

/** Picked from the coupons running today. Those that touch nothing here are listed, but cannot be chosen. */
export function CouponBox({ coupon, lines, catalogue, onChange }: { coupon: string; lines: readonly PricedLine[]; catalogue: Catalogue; onChange: (coupon: string) => void }) {
  const used = lines.filter((l) => coupon && l.coupon === coupon);
  const saved = used.reduce((sum, l) => sum + Math.max(0, bookedListPrice(l) - l.unitPricePaise) * l.boxes, 0);

  if (coupon) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <span>
          Coupon <b>{coupon}</b>
        </span>
        <span className={used.length ? "text-status-success-fg" : "font-semibold text-status-warning-fg"}>{used.length ? `saved ${formatMoney(saved)}` : "does not apply to anything here yet"}</span>
        <button type="button" data-coupon className="font-semibold text-brand-700 hover:underline pointer-coarse:min-h-11" onClick={() => onChange("")}>
          Remove
        </button>
      </p>
    );
  }

  const open = lines.filter((l) => !l.complimentary && !l.ownPricePaise);
  const options = (catalogue.offers ?? [])
    .filter((offer) => offer.code)
    .map((offer) => {
      // Nothing on it yet: any coupon may be chosen ahead of the items.
      const fits = !lines.length || open.some((l) => offerApplies(offer, l, catalogue));
      return {
        value: offer.code!,
        label: offer.code!,
        hint: offOf(offer),
        description: fits ? offer.name : `${offer.name} · not for these items`,
        keywords: offer.name,
        disabled: !fits,
      };
    })
    .sort((a, z) => Number(a.disabled) - Number(z.disabled) || a.label.localeCompare(z.label));

  if (!options.length) return <p className="text-xs text-slate-500">No coupons are running today.</p>;
  return (
    <div data-coupon-box className="flex min-w-0 items-center gap-2">
      <Combobox className="min-w-0 flex-1" aria-label="Coupon" placeholder="Choose a coupon" searchPlaceholder="Code or offer name" searchable options={options} value={null} onChange={onChange} />
      <Kbd className="pointer-coarse:hidden">{keyLabel(BY_HAND_KEYS.coupon)}</Kbd>
    </div>
  );
}

/** Own prices for a booked order, typed when it is billed: before its invoice is made. */
export function PriceDialog({ order, onClose, onSaved }: { order: OrderDetail; onClose: () => void; onSaved: (order: OrderDetail) => void }) {
  const { client } = useApp();
  const { save, busy, error } = useSave();
  const [typed, setTyped] = useState<Record<string, number | null>>({});
  const priceOf = (l: PricedLine) => (l.id in typed ? typed[l.id]! : (l.ownPricePaise ?? null));
  const changed = order.lines.filter((l) => !l.complimentary && priceOf(l) !== (l.ownPricePaise ?? null)).map((l) => ({ lineId: l.id, ownPricePaise: priceOf(l) }));
  const first = order.lines.find((l) => !l.complimentary)?.id;
  const submit = () =>
    void save(async () => {
      onSaved(await client.post<OrderDetail>(`/api/orders/${order.id}/actions`, { action: "price", prices: changed }));
      onClose();
    }, "Prices saved");

  return (
    <FormDialog title={`Prices on ${order.orderNo}`} submit="Save prices" size="lg" busy={busy} error={error} disabled={!changed.length} onClose={onClose} onSubmit={submit}>
      <p className="text-sm text-slate-600">Type your own price for one box or unit. Left empty, the shop’s price stands.</p>
      <ul className="divide-y divide-border">
        {order.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="font-semibold">
                {l.boxes} × {l.title}
              </span>
              <span className="block text-xs text-slate-500">List {formatMoney(bookedListPrice(l))} each</span>
            </span>
            {l.complimentary ? (
              <StatusBadge tone="warning">Complimentary</StatusBadge>
            ) : (
              <OwnPriceBox paise={priceOf(l)} listPaise={bookedListPrice(l)} label={l.title} autoFocus={l.id === first} onChange={(paise) => setTyped((was) => ({ ...was, [l.id]: paise }))} />
            )}
          </li>
        ))}
      </ul>
    </FormDialog>
  );
}

export function FreeReason({ value, error, onChange, onDone }: { value: string; error?: string; onChange: (value: string) => void; onDone?: () => void }) {
  return (
    <div className="min-w-0">
      <input
        data-free-reason
        className="input w-full"
        aria-label="Why is it given free?"
        aria-invalid={Boolean(error) || undefined}
        placeholder="Why is it given free?"
        maxLength={200}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onDone ? onEnter(onDone) : undefined}
      />
      {error ? <p className="mt-1 text-xs font-semibold text-status-error-fg">{error}</p> : null}
    </div>
  );
}
