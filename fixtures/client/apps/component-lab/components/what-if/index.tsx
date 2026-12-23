import { useEffect, useState } from "react";
import { offerDownload, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";
import NumberFlow from "@number-flow/react";
import { Slider } from "radix-ui";

type Options = { ad_return: number };
const FIELDS = [
  { key: "spend", label: "Ad spend", min: -100, max: 100 },
  { key: "price", label: "Prices", min: -30, max: 30 },
  { key: "cost", label: "Product costs", min: -30, max: 30 },
] as const;
const START = { spend: 0, price: 0, cost: 0 };
const signed = (value: number) => (value > 0 ? `+${String(value)}%` : `${String(value)}%`);

export default function WhatIf({ data, options, format }: ComponentProps<Options>) {
  const [change, setChange] = useState(START);
  const row = data?.rows[0];
  const revenue = Number(row?.["blended_performance.net_revenue"] ?? 0);
  const profit = Number(row?.["blended_performance.gross_profit"] ?? 0);
  const spend = Number(row?.["blended_performance.total_ad_spend"] ?? 0);

  const cost = revenue - profit;
  const extra = spend * (change.spend / 100);
  const gained = extra * options.ad_return;
  const volume = revenue === 0 ? 1 : Math.max(0, 1 + gained / revenue);
  const newRevenue = revenue * volume * (1 + change.price / 100);
  const newCost = cost * volume * (1 + change.cost / 100);
  const newSpend = spend + extra;
  const now = revenue - cost - spend;
  const then = newRevenue - newCost - newSpend;
  const lines = [
    { line: "Net revenue", now: revenue, then: newRevenue },
    { line: "Product costs", now: -cost, then: -newCost },
    { line: "Ad spend", now: -spend, then: -newSpend },
    { line: "Left after ads", now, then },
  ];

  useEffect(() => {
    offerDownload({
      name: "What-if",
      columns: [
        { name: "line", title: "Line" },
        { name: "now", title: "Now" },
        { name: "then", title: "What if" },
      ],
      rows: lines,
    });
  }, [data, change, options.ad_return]);

  if (row === undefined) return <EmptyState />;
  const better = then >= now;
  return (
    <div className="flex h-full flex-col justify-between gap-4 text-sm">
      <div>
        <p className="text-fg-2">Left after product costs and ads</p>
        <p className="mt-1 flex items-baseline gap-3">
          <span className="text-3xl font-medium" data-result>
            <NumberFlow
              value={Math.round(then)}
              locales="en-US"
              format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }}
            />
          </span>
          <span
            className={then === now ? "text-fg-3" : better ? "text-good" : "text-bad"}
            data-difference
          >
            {then === now
              ? "as it is today"
              : `${better ? "+" : "−"}${format.number(Math.abs(then - now), { style: "currency", decimals: 0 })}`}
          </span>
        </p>
      </div>
      <div className="flex flex-col gap-4">
        {FIELDS.map(({ key, label, min, max }) => (
          <div key={key} className="grid grid-cols-[7rem_1fr_3.5rem] items-center gap-3">
            <span className="text-fg-2">{label}</span>
            <Slider.Root
              className="relative flex h-5 items-center"
              value={[change[key]]}
              min={min}
              max={max}
              onValueChange={([next]) => setChange({ ...change, [key]: next ?? 0 })}
            >
              <Slider.Track className="relative h-1 grow rounded-full bg-sunken">
                <div
                  className="absolute -top-1 left-1/2 h-3 w-px"
                  style={{ background: "var(--theme-border)" }}
                />
              </Slider.Track>
              <Slider.Thumb
                aria-label={label}
                className="block size-4 rounded-full border-2"
                style={{ background: "var(--theme-card)", borderColor: "var(--theme-text-2)" }}
              />
            </Slider.Root>
            <span className="text-right tabular-nums">{signed(change[key])}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-4 text-xs text-fg-3">
        <span>
          Assumes each extra ad dollar brings{" "}
          {format.number(options.ad_return, { style: "currency", decimals: 2 })} of sales, and
          prices don’t change demand.
        </span>
        <button
          type="button"
          className="shrink-0 rounded-control border border-line-faint px-2.5 py-1 text-fg-2"
          onClick={() => setChange(START)}
        >
          Reset
        </button>
      </div>
    </div>
  );
}
