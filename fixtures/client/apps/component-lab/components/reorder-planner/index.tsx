import { useEffect, useMemo, useState } from "react";
import { offerDownload, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";
import Fuse from "fuse.js";
import { SearchIcon } from "lucide-react";
import { Slider } from "radix-ui";

type Options = { lead_time: number; safety: number };

export default function ReorderPlanner({ data, options, format }: ComponentProps<Options>) {
  const [lead, setLead] = useState(options.lead_time);
  const [search, setSearch] = useState("");
  useEffect(() => setLead(options.lead_time), [options.lead_time]);

  const products = useMemo(
    () =>
      (data?.rows ?? []).flatMap((row) => {
        const sold = Number(row["store_inventory.units_sold_30d"] ?? 0);
        const stock = Number(row["store_inventory.available_units"] ?? 0);
        const product = row["store_inventory.product_title"];
        if (product === null || product === undefined || sold <= 0) return [];
        const perDay = sold / 30;
        return [{ product: String(product), stock, perDay, days: stock / perDay }];
      }),
    [data],
  );
  const plan = useMemo(
    () =>
      products
        .map((row) => ({
          ...row,
          order: Math.max(0, Math.ceil(row.perDay * (lead + options.safety) - row.stock)),
        }))
        .toSorted((a, b) => a.days - b.days),
    [products, lead, options.safety],
  );
  const shown = useMemo(
    () =>
      search.trim() === ""
        ? plan
        : new Fuse(plan, { keys: ["product"], threshold: 0.35 })
            .search(search)
            .map((hit) => hit.item),
    [plan, search],
  );
  const late = plan.filter((row) => row.days < lead).length;

  useEffect(() => {
    offerDownload({
      name: "Reorder plan",
      columns: [
        { name: "product", title: "Product" },
        { name: "stock", title: "In stock" },
        { name: "days", title: "Days left" },
        { name: "order", title: "Order now" },
      ],
      rows: shown.map(({ product, stock, days, order }) => ({
        product,
        stock,
        days: Math.round(days),
        order,
      })),
    });
  }, [shown]);

  if (products.length === 0) return <EmptyState />;
  const scale = Math.max(60, lead * 2);
  return (
    <div className="flex h-full flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 rounded-control border border-line-faint px-2.5 py-1.5">
          <SearchIcon className="size-4 text-fg-3" />
          <input
            aria-label="Find a product"
            className="w-36 bg-transparent outline-none placeholder:text-fg-3"
            placeholder="Find a product"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="flex items-center gap-3">
          <span className="text-fg-2">Lead time</span>
          <Slider.Root
            className="relative flex h-5 w-36 items-center"
            value={[lead]}
            min={5}
            max={90}
            onValueChange={([next]) => setLead(next ?? lead)}
          >
            <Slider.Track className="relative h-1 grow rounded-full bg-sunken">
              <Slider.Range
                className="absolute h-full rounded-full"
                style={{ background: "var(--theme-text-2)" }}
              />
            </Slider.Track>
            <Slider.Thumb
              aria-label="Lead time in days"
              className="block size-4 rounded-full border-2"
              style={{ background: "var(--theme-card)", borderColor: "var(--theme-text-2)" }}
            />
          </Slider.Root>
          <span className="w-14 tabular-nums">{lead} days</span>
        </div>
        <span className="ml-auto text-fg-2" data-late>
          <b className={late > 0 ? "font-medium text-bad" : "font-medium text-good"}>{late}</b> of{" "}
          {plan.length} run out before a new order lands
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full">
          <thead className="text-left text-xs text-fg-3">
            <tr>
              <th className="pb-2 font-normal">Product</th>
              <th className="pb-2 text-right font-normal">In stock</th>
              <th className="w-1/3 pb-2 pl-6 font-normal">Days left</th>
              <th className="pb-2 text-right font-normal">Order now</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr
                key={row.product}
                className="border-t border-line-faint"
                data-product={row.product}
              >
                <td className="py-2">{row.product}</td>
                <td className="text-right tabular-nums">{format.number(row.stock)}</td>
                <td className="pl-6">
                  <div className="flex items-center gap-3">
                    <div className="relative h-2 flex-1 rounded-full bg-sunken">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, (row.days / scale) * 100)}%`,
                          background: row.days < lead ? "var(--theme-bad)" : "var(--theme-good)",
                        }}
                      />
                      <div
                        className="absolute -inset-y-1 w-px"
                        style={{
                          left: `${(lead / scale) * 100}%`,
                          background: "var(--theme-text-2)",
                        }}
                      />
                    </div>
                    <span className="w-8 text-right tabular-nums">{Math.round(row.days)}</span>
                  </div>
                </td>
                <td className="text-right font-medium tabular-nums">
                  {row.order === 0 ? "—" : format.number(row.order)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? (
          <p className="py-6 text-center text-fg-3">No product matches “{search}”.</p>
        ) : null}
      </div>
    </div>
  );
}
