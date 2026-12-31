/** One sweet or special box: what it is, what it costs and has cost, how it sells, and who buys it. */
import { useState } from "react";
import { Pencil } from "lucide-react";
import {
  CATEGORY_LABELS,
  formatDateTime,
  formatDay,
  formatMoney,
  formatQty,
  formatWeight,
  offerCut,
  stockUnit,
  todayIso,
  type AvailabilityRow,
  type BoxType,
  type BuyerRow,
  type Catalogue,
  type ItemDetail,
  type Offer,
  type Product,
} from "@hetal/core";
import { BarList, Button, ChartCard, Link, StatTile, StatusBadge, cn, keyLabel, useShortcuts } from "@hetal/ui";
import { useApp, useCan, useQuery } from "../context";
import { BoxModal, PRICES, Photo, ProductModal, shelfLife } from "../parts/CatalogueForms";
import { AuditList, PriceHistoryTable } from "../parts/History";
import { BackButton, Facts, MonthlyChart, OrdersTable, Panel, Section, Tiles, useGoBack, type Fact } from "../parts/Insights";
import { longDate, plural, rupees } from "../parts/period";
import { LoadError, Loading, Page } from "../parts/shared";

export function ItemDetailScreen({ kind, itemRef }: { kind: "product" | "box"; itemRef: string }) {
  const { client } = useApp();
  const goBack = useGoBack("/catalogue");
  // The catalogue comes too: it names what a box holds, and finds the related items.
  const query = useQuery(
    async () => {
      const [item, catalogue, stock] = await Promise.all([
        client.get<ItemDetail>(`/api/${kind === "box" ? "box-types" : "products"}/${itemRef}`),
        client.get<Catalogue>("/api/catalogue"),
        // A special box is made from the sweets' stock and has none of its own. Someone who may not see stock still sees the rest.
        kind === "box" ? [] : client.get<AvailabilityRow[]>("/api/stock/availability").catch(() => []),
      ]);
      return { item, catalogue, stock };
    },
    [kind, itemRef],
    ["catalogue", "orders", "stock"],
  );
  useShortcuts([{ keys: "esc", label: "Back", group: "This item", bar: true, run: goBack }]);

  if (!query.data) {
    return (
      <Page
        wide
        title={
          <span className="flex items-center gap-2">
            <BackButton onClick={goBack} />
            {kind === "box" ? "Special box" : "Sweet"}
          </span>
        }
      >
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : <Loading />}
      </Page>
    );
  }
  return <Detail {...query.data} error={query.error} onReload={query.reload} onBack={goBack} />;
}

/** The price of one box after the best running offer, or null when none lowers it. */
function offered(offers: Offer[], paise: number): { name: string; paise: number } | null {
  let best: { name: string; paise: number } | null = null;
  for (const offer of offers) {
    const price = paise - offerCut(offer, paise);
    if (price < (best?.paise ?? paise)) best = { name: offer.name, paise: price };
  }
  return best;
}

const offerText = (o: Offer) => `${o.kind === "percent" ? `${o.value}%` : formatMoney(o.value)} off${o.kind === "amount" ? " each box" : ""}`;

/** The smallest pack it is sold in, as "250 g ₹200". */
function fromPrice(p: Product): string {
  const first = PRICES.find(([field]) => p[field] !== null);
  return first ? `${first[1]} ${formatMoney(p[first[0]])}` : "";
}

const sweetPath = (p: Product) => `/catalogue/${p.ref ?? p.id}`;
const boxPath = (b: BoxType) => `/catalogue/box/${b.ref ?? b.id}`;

interface Linked {
  key: string;
  path: string;
  name: string;
  detail: string;
}

function Chips({ links }: { links: Linked[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {links.map((l) => (
        <li key={l.key}>
          <Link href={l.path} className="inline-block rounded-lg bg-slate-100 px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-brand-100">
            {l.name} {l.detail ? <span className="font-normal text-slate-500">· {l.detail}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Detail({ item, catalogue, stock, error, onReload, onBack }: { item: ItemDetail; catalogue: Catalogue; stock: AvailabilityRow[]; error: string | null; onReload: () => void; onBack: () => void }) {
  const { nav } = useApp();
  const can = useCan();
  const [editing, setEditing] = useState(false);
  const { product, box, totals } = item;
  const record = product ?? box;
  const word = box ? "box" : "sweet";
  useShortcuts([{ keys: "e", label: `Edit ${word}`, group: "This item", bar: true, disabled: !record, run: () => setEditing(true) }]);
  if (!record) return null;

  const today = todayIso();
  // A coupon's price is only for whoever has the code.
  const running = item.offers.filter((o) => o.isActive && !o.code && o.startsOn <= today && o.endsOn >= today);
  const prices = product
    ? PRICES.flatMap(([field, label]) => {
        const paise = product[field];
        return paise === null ? [] : [{ label: field === "priceEachPaise" && product.unitLabel ? `${label} · ${product.unitLabel}` : label, paise }];
      })
    : [{ label: `Box of ${box!.pieces}`, paise: box!.pricePaise }];
  const lastChange = item.priceHistory[0];

  const held = product ? stock.find((r) => r.productId === product.id) : undefined;
  const qty = (n: number) => formatQty(n, stockUnit(product!));

  const facts: Fact[] = product
    ? [
        { label: "Code", value: product.code ?? "" },
        { label: "Category", value: CATEGORY_LABELS[product.category] },
        { label: "Shelf life", value: shelfLife(product) },
        { label: "Pieces per 250 g", value: product.piecesPer250g },
        { label: "One piece is", value: product.unitLabel },
        { label: "GST rate", value: product.gstRate == null ? "" : `${product.gstRate}%` },
        { label: "HSN code", value: product.hsn ?? "" },
        { label: "Low-stock level", value: product.minStockQty == null ? "" : qty(product.minStockQty) },
        ...(held
          ? [
              {
                label: "Finished stock",
                value: (
                  <span className={cn(held.low && "font-semibold text-status-warning-fg")}>
                    {qty(Math.max(0, held.onHandQty))} in stock · {qty(held.blockedQty)} due for orders today · {qty(held.freeQty)} free{held.low ? " · low" : ""}
                  </span>
                ),
                wide: true,
              },
            ]
          : []),
        ...(product.priceNote ? [{ label: "Price note", value: <span className="text-status-warning-fg">{product.priceNote}</span>, wide: true }] : []),
        { label: "Description", value: product.description, wide: true },
        { label: "Ingredients", value: product.ingredients, wide: true },
        // Only what has been filled in: empty rows are noise.
      ].filter((fact) => fact.value !== "" && fact.value !== null && fact.value !== "—")
    : [
        { label: "Pieces", value: box!.pieces },
        { label: "Varieties", value: box!.varietyCount ? `Exactly ${box!.varietyCount}` : "Any number" },
        { label: "Pieces of each", value: box!.piecesPerVariety ?? "Any split" },
        { label: "Sweets allowed", value: box!.allowedCategory ? `${CATEGORY_LABELS[box!.allowedCategory]} only` : "Any sweet" },
      ];

  const sweets: Linked[] = product
    ? catalogue.products.filter((p) => p.category === product.category && p.id !== product.id && p.isActive).map((p) => ({ key: p.id, path: sweetPath(p), name: p.name, detail: fromPrice(p) }))
    : (box!.contents ?? []).flatMap((id) => {
        const p = catalogue.products.find((found) => found.id === id);
        return p ? [{ key: p.id, path: sweetPath(p), name: p.name, detail: fromPrice(p) }] : [];
      });
  const boxes: Linked[] = catalogue.boxTypes
    .filter((b) => (product ? b.contents?.includes(product.id) : b.id !== box!.id && b.isActive))
    .map((b) => ({ key: b.id, path: boxPath(b), name: b.name, detail: formatMoney(b.pricePaise) }));
  const related = [
    { label: product ? `Other ${CATEGORY_LABELS[product.category]}` : "Usually holds", links: sweets },
    { label: product ? "Special boxes that hold it" : "Other special boxes", links: boxes },
  ].filter((group) => group.links.length);

  const showPacks = Boolean(product) || item.packs.length > 1;
  const together = new Map(item.boughtWith.map((b) => [`${b.kind}:${b.ref}`, b]));
  // Weight for a sweet sold by weight, pieces for one that only went into special boxes (and for a box). One sold by
  // the piece has neither, so it gets the average order instead.
  const amount =
    totals.weightGrams > 0
      ? { label: "Weight sold", value: formatWeight(totals.weightGrams), hint: totals.pieces ? `and ${totals.pieces.toLocaleString("en-IN")} pc in special boxes` : undefined }
      : totals.pieces > 0
        ? { label: "Pieces sold", value: totals.pieces.toLocaleString("en-IN"), hint: undefined }
        : { label: "Average per order", value: rupees(totals.orders ? Math.round(totals.valuePaise / totals.orders) : 0), hint: undefined };

  return (
    <Page
      wide
      title={
        <span className="flex flex-wrap items-center gap-2">
          <BackButton onClick={onBack} />
          <Photo src={record.imageUrl} size={28} />
          <span className="min-w-0 break-words">{record.name}</span>
          <StatusBadge tone={record.isActive ? "success" : "neutral"}>{record.isActive ? "On sale" : "Switched off"}</StatusBadge>
          {product?.priceNote ? <StatusBadge tone="warning">Check price</StatusBadge> : null}
          {running.length ? <StatusBadge tone="info">Offer running</StatusBadge> : null}
        </span>
      }
      description={product ? `${product.code ? `Code ${product.code} · ` : ""}${CATEGORY_LABELS[product.category]} · shelf life ${shelfLife(product)}` : `Special box · ${box!.pieces} pieces`}
      actions={
        <Button onClick={() => setEditing(true)}>
          <Pencil size={16} /> Edit {word} (E)
        </Button>
      }
    >
      {error ? (
        <div className="mb-4">
          <LoadError message={error} onRetry={onReload} />
        </div>
      ) : null}

      <Tiles>
        <StatTile label="Sales value" value={rupees(totals.valuePaise)} hint="Confirmed orders" />
        <StatTile label="Orders" value={totals.orders.toLocaleString("en-IN")} />
        <StatTile label="Boxes" value={totals.boxes.toLocaleString("en-IN")} />
        <StatTile label={amount.label} value={amount.value} hint={amount.hint} />
        <StatTile label="Customers" value={totals.customers.toLocaleString("en-IN")} />
        <StatTile label="Last sold" value={totals.lastDate ? longDate(totals.lastDate) : "—"} hint={totals.firstDate ? `First sold ${longDate(totals.firstDate)}` : "Not sold yet"} />
      </Tiles>

      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        <Panel title="Details" className="lg:col-span-2">
          <Facts facts={facts} />
        </Panel>
        <Panel title="Current prices" description={lastChange ? `${lastChange.from ? "Last changed" : "Set"} ${formatDateTime(lastChange.at)} by ${lastChange.by}` : "Not changed since history began"}>
          {prices.length ? (
            <ul className="divide-y divide-border">
              {prices.map((price) => {
                const cut = offered(running, price.paise);
                return (
                  <li key={price.label} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1 first:pt-0 last:pb-0">
                    <span className="min-w-0 text-sm text-slate-600">{price.label}</span>
                    <span className="ml-auto flex flex-wrap items-baseline justify-end gap-x-2 tabular-nums">
                      <span className={cn("font-semibold", cut && "font-normal text-slate-400 line-through")}>{formatMoney(price.paise)}</span>
                      {cut ? (
                        <span className="font-semibold text-status-success-fg" title={`With ${cut.name}`}>
                          {formatMoney(cut.paise)}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-status-warning-fg">No price is set, so it cannot be sold.</p>
          )}
          {running.length ? <p className="mt-1 text-xs text-status-success-fg">In green: the price with {running.map((o) => o.name).join(", ")}</p> : null}
          {box && box.pieces ? <p className="mt-1 text-xs text-slate-500">About {formatMoney(Math.round(box.pricePaise / box.pieces))} a piece</p> : null}
        </Panel>
      </div>

      <Section title="Price history" className="mt-3">
        <div className={item.priceHistory.length ? undefined : "panel p-4"}>
          <PriceHistoryTable rows={item.priceHistory} />
        </div>
      </Section>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <MonthlyChart months={item.months} title="Sales by month" emptyText="Nothing sold in the last 12 months." className={showPacks ? "xl:col-span-2" : "xl:col-span-3"} />
        {showPacks ? (
          <ChartCard
            title="How it sells"
            description="Boxes by pack, mixed box and special box"
            table={{
              columns: [
                { key: "pack", header: "Pack" },
                { key: "boxes", header: "Boxes", numeric: true },
                { key: "value", header: "Value", numeric: true },
              ],
              rows: item.packs.map((p) => ({ key: p.label, cells: { pack: p.label, boxes: p.boxes, value: rupees(p.valuePaise) } })),
            }}
          >
            <BarList
              ariaLabel="Boxes sold by pack and box"
              valueLabel=""
              showShare
              formatValue={(n) => plural(n, "box", "boxes")}
              items={item.packs.map((p) => ({ key: p.label, label: p.label, value: p.boxes }))}
              emptyText="Nothing sold yet."
            />
          </ChartCard>
        ) : null}
      </div>

      <Section title="Customers who buy this most" description="Top 10 by value" className="mt-3">
        <Buyers buyers={item.buyers} total={totals.valuePaise} />
      </Section>

      <Section title="Recent orders" description={`Latest 20 with this ${word}, cancelled ones left out · due is for the whole order`} className="mt-3">
        <OrdersTable orders={item.recentOrders} withCustomer noteLabel="What" amountLabel={`This ${word}`} empty={`No order has this ${word} yet.`} />
      </Section>

      <div className="mt-3 grid items-start gap-3 lg:grid-cols-2">
        <Panel title="Bought together" description="What else is on the same orders">
          <BarList
            ariaLabel="Items bought on the same orders, most often first"
            valueLabel="together"
            ranked
            formatValue={(n) => plural(n, "order")}
            items={[...together].map(([key, b]) => ({ key, label: b.name, value: b.orders }))}
            onSelect={(row) => {
              const found = together.get(row.key);
              if (found) nav.push(found.kind === "box" ? `/catalogue/box/${found.ref}` : `/catalogue/${found.ref}`);
            }}
            emptyText="Nothing else has been ordered with it yet."
          />
        </Panel>
        <Panel title="Related">
          {related.length ? (
            <div className="space-y-3">
              {related.map((group) => (
                <div key={group.label}>
                  <p className="mb-1.5 text-xs text-slate-500">{group.label}</p>
                  <Chips links={group.links} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Nothing related in the catalogue.</p>
          )}
        </Panel>
        <Panel
          title="Offers"
          description="Running or coming"
          action={
            can("discounts") ? (
              <Link href="/offers" className="text-sm font-semibold text-brand-700 hover:underline">
                Open offers<span className="max-sm:hidden"> ({keyLabel("alt+o")})</span>
              </Link>
            ) : undefined
          }
        >
          {item.offers.length ? (
            <ul className="divide-y divide-border text-sm">
              {item.offers.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <span className="font-semibold">{o.name}</span> <span className="text-slate-600">· {offerText(o)}{o.code ? ` · with coupon ${o.code}` : ""}</span>
                    <span className="block text-xs text-slate-500">
                      {formatDay(o.startsOn)} to {formatDay(o.endsOn)}
                    </span>
                  </span>
                  <StatusBadge tone={o.startsOn > today ? "neutral" : "success"}>{o.startsOn > today ? "Coming" : "Running"}</StatusBadge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No offer applies to it.</p>
          )}
        </Panel>
        <Panel title="Change history">
          <div className="max-h-96 overflow-y-auto">
            <AuditList entries={item.history} />
          </div>
        </Panel>
      </div>

      {editing && product ? <ProductModal product={product} onClose={() => setEditing(false)} onSaved={onReload} /> : null}
      {editing && box ? <BoxModal box={box} onClose={() => setEditing(false)} onSaved={onReload} /> : null}
    </Page>
  );
}

function Buyers({ buyers, total }: { buyers: BuyerRow[]; total: number }) {
  const { nav } = useApp();
  const can = useCan();
  const open = can("customers");
  if (!buyers.length) return <p className="panel p-4 text-sm text-slate-500">No one has bought it yet.</p>;
  return (
    <div className="table-card">
      <table className="table-quiet">
        <thead>
          <tr>
            <th className="max-md:hidden">#</th>
            <th>Customer</th>
            <th>Mobile</th>
            <th className="text-right">Orders</th>
            <th className="text-right">Boxes</th>
            <th className="text-right">Value</th>
            <th className="text-right max-md:hidden">Share of sales</th>
            <th className="max-md:hidden">Last order</th>
          </tr>
        </thead>
        <tbody>
          {buyers.map((b, i) => (
            <tr key={b.customerId} className={cn(open && "cursor-pointer")} onClick={open ? () => nav.push(`/customers/${b.ref}`) : undefined}>
              <td className="text-slate-500 tabular-nums max-md:hidden">{i + 1}</td>
              <td className="min-w-32">
                {open ? (
                  <button type="button" className="text-left font-semibold">
                    {b.name}
                  </button>
                ) : (
                  <span className="font-semibold">{b.name}</span>
                )}
              </td>
              <td className="whitespace-nowrap tabular-nums">{b.phone}</td>
              <td className="text-right tabular-nums">{b.orders}</td>
              <td className="text-right tabular-nums">{b.boxes}</td>
              <td className="text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(b.valuePaise)}</td>
              <td className="text-right text-slate-600 tabular-nums max-md:hidden">{total ? `${Math.round((b.valuePaise / total) * 100)}%` : "—"}</td>
              <td className="whitespace-nowrap text-slate-600 max-md:hidden">{formatDay(b.lastDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
