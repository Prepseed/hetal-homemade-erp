/** Everything on sale. A row opens that sweet's or box's own page (screens/ItemDetail). */
import { useState, type CSSProperties } from "react";
import { Plus } from "lucide-react";
import { CATEGORY_LABELS, formatMoney, type Catalogue, type Category } from "@hetal/core";
import { Button, Combobox, EmptyState, SearchInput, StatusBadge, Switch, Tabs, useShortcuts, keyLabel } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { BoxModal, CATEGORY_OPTIONS, PRICES, Photo, ProductModal, newBox, newProduct, shelfLife, type BoxForm, type ProductForm } from "../parts/CatalogueForms";
import { codeFirst } from "../parts/itemCode";
import { LoadError, Loading, Page } from "../parts/shared";

/** The first few rows arrive one after another. */
const rowDelay = (index: number) => ({ "--i": Math.min(index, 6) }) as CSSProperties;

export function CatalogueScreen() {
  const { client, nav } = useApp();
  // Remembered, so coming back from an item's page finds the list as it was left.
  const [tab, setTab] = useRemembered<"sweets" | "boxes">("catalogue-tab", "sweets");
  const [product, setProduct] = useState<ProductForm | null>(null);
  const [box, setBox] = useState<BoxForm | null>(null);
  const [search, setSearch] = useRemembered<string>("catalogue-search", "");
  const [category, setCategory] = useRemembered<Category | "">("catalogue-category", "");
  const [off, setOff] = useRemembered<"show" | "hide">("catalogue-off", "show");
  const showOff = off === "show";
  const query = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const data = query.data;

  const words = search.trim().toLowerCase();
  const shown = codeFirst(
    (data?.products ?? []).filter((p) => (!category || p.category === category) && (showOff || p.isActive) && (!words || `${p.code ?? ""} ${p.name} ${p.ingredients} ${p.tags.join(" ")}`.toLowerCase().includes(words))),
    words,
    (p) => p.code,
  );
  /** A price column nothing in the list is sold by is left out. */
  const priced = PRICES.filter(([field]) => shown.some((p) => p[field] !== null));
  const nameOf = (id: string) => data?.products.find((p) => p.id === id)?.name;
  const addNew = () => (tab === "sweets" ? setProduct(newProduct) : setBox(newBox));
  useShortcuts([{ keys: "alt+a", label: tab === "sweets" ? "Add item" : "Add box type", group: "Catalogue", bar: true, run: addNew }]);

  return (
    <Page
      wide
      title="Catalogue"
      description="Everything offered on the order form. Open an item for its prices, sales and buyers."
      actions={
        <Button onClick={addNew}>
          <Plus size={16} /> Add {tab === "sweets" ? "item" : "box type"} ({keyLabel("alt+a")})
        </Button>
      }
    >
      <Tabs
        tabs={[
          { key: "sweets", label: "Items", count: data?.products.length },
          { key: "boxes", label: "Special boxes", count: data?.boxTypes.length },
        ]}
        value={tab}
        onChange={(key) => setTab(key as "sweets" | "boxes")}
        label="Catalogue"
      />
      <div className="mt-4 space-y-3">
        {query.error ? <LoadError message={query.error} onRetry={query.reload} /> : null}
        {tab === "sweets" ? (
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput className="w-full sm:w-64" delay={100} label="Search the catalogue" placeholder="Search code, name or ingredient…" value={search} onChange={setSearch} />
            <Combobox
              className="w-full sm:w-56"
              aria-label="Category"
              searchPlaceholder="Search categories…"
              value={category}
              options={[{ value: "", label: "All categories" }, ...CATEGORY_OPTIONS]}
              onChange={(value) => setCategory(value as Category | "")}
            />
            <Switch size="sm" label="Show switched off" checked={showOff} onChange={(next) => setOff(next ? "show" : "hide")} />
            <span className="ml-auto text-xs text-slate-500 tabular-nums">
              {shown.length} of {data?.products.length ?? 0}
            </span>
          </div>
        ) : null}
        {!data ? (
          query.error ? null : <Loading />
        ) : tab === "sweets" ? (
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Item</th>
                  <th className="max-md:hidden">Category</th>
                  {priced.map(([field, label]) => (
                    <th key={field} className="text-right">
                      {label}
                    </th>
                  ))}
                  <th className="max-lg:hidden">Shelf life</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p, i) => (
                  <tr key={p.id} style={rowDelay(i)} className="row-enter cursor-pointer" onClick={() => nav.push(`/catalogue/${p.ref ?? p.id}`)}>
                    <td className="whitespace-nowrap text-slate-600 tabular-nums">{p.code || <span className="text-slate-300">·</span>}</td>
                    <td>
                      <span className="flex items-center gap-3">
                        <Photo src={p.imageUrl} size={28} />
                        <button type="button" className="w-36 text-left font-semibold sm:w-48">
                          {p.name}
                        </button>
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-slate-600 max-md:hidden">{CATEGORY_LABELS[p.category]}</td>
                    {priced.map(([field]) => (
                      <td key={field} className="text-right whitespace-nowrap tabular-nums">
                        {p[field] === null ? <span className="text-slate-300">·</span> : formatMoney(p[field])}
                        {field === "priceEachPaise" && p.unitLabel ? <span className="block text-xs text-slate-500">{p.unitLabel}</span> : null}
                      </td>
                    ))}
                    <td className="whitespace-nowrap text-slate-600 max-lg:hidden">{shelfLife(p)}</td>
                    <td>
                      <span className="flex gap-1">
                        <StatusBadge tone={p.isActive ? "success" : "neutral"}>{p.isActive ? "On sale" : "Off"}</StatusBadge>
                        {/* The reason is in the tooltip, and in full when the item is opened. */}
                        {p.priceNote ? (
                          <span title={p.priceNote}>
                            <StatusBadge tone="warning">Check price</StatusBadge>
                          </span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length ? <EmptyState variant="line" tone="neutral" title="Nothing matches these filters." /> : null}
          </div>
        ) : (
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>Box</th>
                  <th className="text-right">Pieces</th>
                  <th>Rule</th>
                  <th className="text-right">Price</th>
                  <th className="max-md:hidden">Usually holds</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.boxTypes.map((b, i) => (
                  <tr key={b.id} style={rowDelay(i)} className="row-enter cursor-pointer" onClick={() => nav.push(`/catalogue/box/${b.ref ?? b.id}`)}>
                    <td>
                      <span className="flex items-center gap-3">
                        <Photo src={b.imageUrl} />
                        <button type="button" className="text-left font-semibold">
                          {b.name}
                        </button>
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{b.pieces}</td>
                    <td className="min-w-40">
                      {b.varietyCount ? `${b.varietyCount} varieties` : "Any varieties"}
                      {b.piecesPerVariety ? ` × ${b.piecesPerVariety} pc` : ""}
                      {b.allowedCategory ? ` · ${CATEGORY_LABELS[b.allowedCategory]} only` : ""}
                    </td>
                    <td className="text-right whitespace-nowrap tabular-nums">{formatMoney(b.pricePaise)}</td>
                    <td className="min-w-48 text-xs text-slate-600 max-md:hidden">{b.contents?.map(nameOf).filter(Boolean).join(", ") || "—"}</td>
                    <td>
                      <StatusBadge tone={b.isActive ? "success" : "neutral"}>{b.isActive ? "On sale" : "Off"}</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.boxTypes.length ? <EmptyState variant="line" tone="neutral" title="No special boxes yet." /> : null}
          </div>
        )}
      </div>

      {product ? <ProductModal product={product} onClose={() => setProduct(null)} onSaved={query.reload} /> : null}
      {box ? <BoxModal box={box} onClose={() => setBox(null)} onSaved={query.reload} /> : null}
    </Page>
  );
}
