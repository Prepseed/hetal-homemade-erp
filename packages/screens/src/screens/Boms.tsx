/**
 * What goes into each sweet (a recipe) and into each box (packing). Costs are worked out from the stock as it stands,
 * oldest first, so the list shows what a batch costs today beside what it sells for.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ListTree, Plus, SearchX } from "lucide-react";
import { BOM_PACK_KEYS, CATEGORY_LABELS, formatMoney, formatQty, packKeyLabel, type BomRow, type Catalogue } from "@hetal/core";
import { Button, EmptyState, SearchInput, StatusBadge, Switch, Tabs, cn, keyLabel, useShortcuts } from "@hetal/ui";
import { useApp, useQuery, useRemembered } from "../context";
import { BomDetailModal, marginOf, planPath } from "../parts/BomDetail";
import { perUnit } from "../parts/BomFields";
import { BomForm, type BomStart } from "../parts/BomForm";
import { codeFirst } from "../parts/itemCode";
import { LoadError, Loading, Page } from "../parts/shared";

type Kind = "recipe" | "packing";

/** A line of the list: a BOM, or an item or box still waiting for one. */
interface Entry {
  key: string;
  code?: string;
  name: string;
  group: string;
  bom?: BomRow;
  productId?: string;
  packKey?: string;
}

const enter = (i: number) => (i < 12 ? { className: "row-enter", style: { "--i": Math.min(i, 6) } as CSSProperties } : { className: undefined, style: undefined });
const usesText = (bom: BomRow) => bom.lines.map((l) => `${l.name} ${formatQty(l.qty, l.unit)}`).join(", ");

/** How many batches, or boxes, what is in stock is enough for. */
function enoughFor(bom: BomRow): number {
  const times = Math.min(...bom.lines.map((l) => Math.max(0, l.onHandQty) / l.qty));
  // Part of a batch can be made; part of a box cannot be packed.
  return bom.kind === "packing" ? Math.floor(times) : Math.floor(times * 10) / 10;
}

export function BomsScreen() {
  const { client, nav } = useApp();
  const [tab, setTab] = useRemembered<Kind>("boms-tab", "recipe");
  const [search, setSearch] = useRemembered<string>("boms-search", "");
  const [without, setWithout] = useRemembered<"show" | "hide">("boms-without", "hide");
  const [selected, setSelected] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<BomStart | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const boms = useQuery(() => client.get<BomRow[]>("/api/boms"), [], ["production", "stock", "catalogue"]);
  const catalogue = useQuery(() => client.get<Catalogue>("/api/catalogue"), [], ["catalogue"]);
  const data = boms.data;
  const items = catalogue.data;

  // "/boms?new=1&product=<id>": write the recipe of that item, or change the one it has. Taken up once.
  useEffect(() => {
    const params = new URLSearchParams(nav.search);
    if (params.get("new") !== "1" || !data || !items) return;
    const product = items.products.find((p) => p.id === params.get("product") || p.ref === params.get("product"));
    const bom = data.find((b) => b.productId && b.productId === product?.id);
    setTab("recipe");
    setForm({ kind: "recipe", bom, productId: product?.id });
    nav.replace("/boms");
  }, [nav.search, data, items]);

  const packKeys = [...new Set([...BOM_PACK_KEYS, ...(items?.boxTypes.filter((b) => b.isActive).map((b) => `box:${b.id}`) ?? []), ...(data?.flatMap((b) => (b.packKey ? [b.packKey] : [])) ?? [])])];
  const recipes = data?.filter((b) => b.kind === "recipe") ?? [];
  const packing = data?.filter((b) => b.kind === "packing") ?? [];
  const lacking = items?.products.filter((p) => p.isActive && !recipes.some((b) => b.productId === p.id)) ?? [];

  const entries: Entry[] =
    tab === "recipe"
      ? [
          ...recipes.map((b) => ({ key: b.id, code: b.code, name: b.name, group: b.group, bom: b, productId: b.productId! })),
          ...(without === "show" ? lacking.map((p) => ({ key: p.id, code: p.code, name: p.name, group: CATEGORY_LABELS[p.category], productId: p.id })) : []),
        ]
      : items
        ? packKeys.map((k) => ({ key: k, name: packKeyLabel(k, items), group: "Packing", bom: packing.find((b) => b.packKey === k), packKey: k }))
        : [];
  const words = search.trim().toLowerCase();
  const shown = codeFirst(words ? entries.filter((e) => `${e.code ?? ""} ${e.name} ${e.group} ${e.bom ? usesText(e.bom) : ""}`.toLowerCase().includes(words)) : entries, words, (e) => e.code);
  const at = Math.min(selected, Math.max(0, shown.length - 1));
  const current = shown[at];

  const add = () => setForm({ kind: tab });
  const open = (e: Entry) => (e.bom ? setOpenId(e.bom.id) : setForm({ kind: tab, productId: e.productId, packKey: e.packKey }));
  const edit = (e: Entry) => setForm({ kind: tab, bom: e.bom, productId: e.productId, packKey: e.packKey });
  const plan = (bom: BomRow) => nav.push(planPath(bom.productId!, bom.outputQty));
  const move = (by: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, at + by));
    setSelected(next);
    body.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  const change = (next: Kind) => {
    setTab(next);
    setSelected(0);
  };

  useShortcuts([
    { keys: "alt+a", label: tab === "recipe" ? "Add recipe" : "Add packing BOM", group: "BOMs", bar: true, run: add },
    { keys: "arrowdown", label: "Next line", group: "BOMs", run: () => move(1) },
    { keys: "arrowup", label: "Previous line", group: "BOMs", run: () => move(-1) },
    { keys: "enter", label: "Open", group: "BOMs", bar: true, disabled: !current, run: () => current && open(current) },
    { keys: "e", label: "Edit", group: "BOMs", bar: true, disabled: !current, run: () => current && edit(current) },
    { keys: "p", label: "Plan a batch of it", group: "BOMs", bar: true, disabled: !(tab === "recipe" && current?.bom), run: () => current?.bom && plan(current.bom) },
    { keys: "/", label: "Search", group: "BOMs", bar: true, run: () => searchBox.current?.querySelector("input")?.focus() },
    { keys: "arrowleft", label: "Recipes", group: "BOMs", run: () => change("recipe") },
    { keys: "arrowright", label: "Packing", group: "BOMs", run: () => change("packing") },
  ]);

  const loading = !data || !items;
  const error = boms.error ?? catalogue.error;

  return (
    <Page
      wide
      title="BOMs"
      description="What goes into each item and box, and what it costs today."
      actions={
        <Button onClick={add}>
          <Plus size={16} /> {tab === "recipe" ? "Add recipe" : "Add packing BOM"} ({keyLabel("alt+a")})
        </Button>
      }
    >
      <Tabs
        label="BOMs"
        value={tab}
        onChange={(key) => change(key as Kind)}
        tabs={[
          { key: "recipe", label: "Recipes", count: data ? recipes.length : undefined },
          { key: "packing", label: "Packing", count: data ? packing.length : undefined },
        ]}
      />
      <div className="mt-3 space-y-3">
        {error ? (
          <LoadError
            message={error}
            onRetry={() => {
              boms.reload();
              catalogue.reload();
            }}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <div ref={searchBox} className="w-full sm:w-72">
            <SearchInput delay={100} label="Search BOMs" placeholder={`Code, item or material (press /)`} value={search} onChange={setSearch} />
          </div>
          {tab === "recipe" ? (
            <Switch size="sm" label={`Show items without a recipe (${lacking.length})`} checked={without === "show"} onChange={(on) => setWithout(on ? "show" : "hide")} />
          ) : (
            <span className="text-xs text-slate-500">These are taken out of stock by themselves when orders and counter bills leave.</span>
          )}
        </div>

        {loading ? (
          error ? null : <Loading />
        ) : tab === "recipe" && !recipes.length && without === "hide" ? (
          <EmptyState
            className="panel"
            icon={ListTree}
            title="No recipes yet"
            description="A recipe says what one batch uses. It gives the cost of the batch, and production takes the materials out of stock by it."
            action={
              <Button onClick={add}>
                <Plus size={16} /> Add recipe ({keyLabel("alt+a")})
              </Button>
            }
          />
        ) : !shown.length ? (
          <EmptyState className="panel" icon={SearchX} title="Nothing matches" description="Change the search." />
        ) : (
          <div className="table-card">
            <table className="table-quiet">
              <thead>
                <tr>
                  <th>{tab === "recipe" ? "Item" : "Box"}</th>
                  {tab === "recipe" ? <th className="text-right max-md:hidden">Batch</th> : null}
                  <th className="max-lg:hidden">Uses</th>
                  <th className={cn("text-right", tab === "recipe" && "max-md:hidden")}>{tab === "recipe" ? "Cost of batch" : "Cost per box"}</th>
                  {tab === "recipe" ? (
                    <>
                      <th className="text-right">Cost per kg / pc</th>
                      <th className="text-right max-sm:hidden">Sells at</th>
                      <th className="text-right" title="Selling price without GST, less the cost">
                        Margin
                      </th>
                    </>
                  ) : null}
                  <th className="max-sm:hidden">Stock is enough for</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody ref={body}>
                {shown.map((e, i) => {
                  const look = enter(i);
                  const bom = e.bom;
                  const margin = bom ? marginOf(bom) : null;
                  const unpriced = bom?.lines.some((l) => l.unpriced);
                  const times = bom ? enoughFor(bom) : 0;
                  return (
                    <tr
                      key={e.key}
                      aria-selected={i === at}
                      className={cn("cursor-pointer", look.className)}
                      style={look.style}
                      onMouseDown={() => setSelected(i)}
                      onClick={(event) => !(event.target as HTMLElement).closest("button") && open(e)}
                    >
                      <td className="min-w-36">
                        <span className="block font-semibold">
                          {e.code ? <span className="mr-1.5 rounded bg-slate-100 px-1 text-[11px] font-medium text-slate-600 tabular-nums">{e.code}</span> : null}
                          {e.name}
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          {tab === "recipe" ? e.group : null}
                          {bom && !bom.isActive ? <StatusBadge>Off</StatusBadge> : null}
                          {unpriced ? <StatusBadge tone="warning">No price yet</StatusBadge> : null}
                        </span>
                      </td>
                      {!bom ? (
                        <td colSpan={tab === "recipe" ? 7 : 3} className="text-slate-500">
                          {tab === "recipe" ? "No recipe yet" : "Not set: nothing is taken out of stock for this box"}
                        </td>
                      ) : (
                        <>
                          {tab === "recipe" ? <td className="text-right whitespace-nowrap tabular-nums max-md:hidden">{formatQty(bom.outputQty, bom.unit)}</td> : null}
                          <td className="max-w-96 text-xs text-slate-600 max-lg:hidden">
                            <span className="line-clamp-2" title={usesText(bom)}>
                              {usesText(bom)}
                              {bom.otherCosts.length ? ` · ${bom.otherCosts.map((c) => c.label).join(", ")}` : ""}
                            </span>
                          </td>
                          <td className={cn("text-right whitespace-nowrap tabular-nums", tab === "recipe" && "max-md:hidden")}>{formatMoney(bom.totalCostPaise)}</td>
                          {tab === "recipe" ? (
                            <>
                              <td className="text-right font-semibold whitespace-nowrap tabular-nums">
                                {formatMoney(bom.unitCostPaise)}
                                <span className="font-normal text-slate-500"> /{perUnit(bom.unit)}</span>
                              </td>
                              <td className="text-right whitespace-nowrap tabular-nums max-sm:hidden">{bom.sellPaise === null ? "—" : formatMoney(bom.sellPaise)}</td>
                              <td className={cn("text-right whitespace-nowrap tabular-nums", margin && (margin.paise < 0 ? "text-status-error-fg" : "text-status-success-fg"))}>
                                {margin ? (
                                  <>
                                    <span className="block font-semibold">{margin.percent}%</span>
                                    <span className="block text-xs">{formatMoney(margin.paise)}</span>
                                  </>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </>
                          ) : null}
                          <td className="whitespace-nowrap tabular-nums max-sm:hidden">
                            {times > 0 ? (
                              `${times.toLocaleString("en-IN")} ${tab === "recipe" ? (times === 1 ? "batch" : "batches") : times === 1 ? "box" : "boxes"}`
                            ) : (
                              <StatusBadge tone="warning">{tab === "recipe" ? "Materials short" : "Out"}</StatusBadge>
                            )}
                          </td>
                        </>
                      )}
                      <td className="text-right">
                        <span className="flex justify-end gap-1">
                          {bom ? (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => edit(e)}>
                                Edit
                              </Button>
                              {tab === "recipe" ? (
                                <Button size="sm" variant="ghost" onClick={() => plan(bom)}>
                                  Plan
                                </Button>
                              ) : null}
                            </>
                          ) : (
                            <Button size="sm" variant="ghost" onClick={() => open(e)}>
                              {tab === "recipe" ? "Add recipe" : "Set up"}
                            </Button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {openId ? (
        <BomDetailModal
          id={openId}
          onClose={() => setOpenId(null)}
          onEdit={(bom) => {
            setOpenId(null);
            setForm({ kind: bom.kind, bom });
          }}
        />
      ) : null}
      {form && data && items ? <BomForm start={form} boms={data} catalogue={items} packKeys={packKeys} onClose={() => setForm(null)} onSaved={() => boms.reload()} /> : null}
    </Page>
  );
}
