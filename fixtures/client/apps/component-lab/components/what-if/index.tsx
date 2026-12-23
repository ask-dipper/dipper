import { useEffect, useState } from "react";
import { offerDownload, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, Slider } from "@dipper/kit";
import NumberFlow from "@number-flow/react";

type Options = { ad_return: number };

const FIELDS = [
  { key: "spend", label: "Ad spend", most: 100, unit: "%" },
  { key: "price", label: "Prices", most: 30, unit: "%" },
  { key: "margin", label: "Gross margin", most: 20, unit: " pts" },
] as const;
const START = { spend: 0, price: 0, margin: 0 };

interface Totals {
  revenue: number;
  /** Sales whose cost is known, less that cost, so revenue less profit is not the cost. */
  profit: number;
  spend: number;
}

/** The totals after the changes. */
function changed(
  { revenue, profit, spend }: Totals,
  change: typeof START,
  adReturn: number,
): Totals {
  const extra = spend * (change.spend / 100);
  const volume = revenue === 0 ? 1 : Math.max(0, 1 + (extra * adReturn) / revenue);
  const sold = revenue * volume;
  const raised = sold * (change.price / 100);
  return {
    revenue: sold + raised,
    profit: profit * volume + raised + (sold + raised) * (change.margin / 100),
    spend: spend + extra,
  };
}

export default function WhatIf({ data, options, format }: ComponentProps<Options>) {
  const [change, setChange] = useState(START);
  const read = (name: string) => Number(data?.rows[0]?.[`blended_performance.${name}`] ?? 0);
  const now = {
    revenue: read("net_revenue"),
    profit: read("gross_profit"),
    spend: read("total_ad_spend"),
  };
  const then = changed(now, change, options.ad_return);
  // Totals with nothing to add up still come as one row, of zeros or nulls.
  const empty = now.revenue === 0 && now.spend === 0;

  useEffect(() => {
    offerDownload(
      empty
        ? null
        : {
            name: "What-if",
            columns: [
              { name: "line", title: "Line" },
              { name: "now", title: "Now" },
              { name: "then", title: "What if" },
            ],
            rows: [
              { line: "Net revenue", now: now.revenue, then: then.revenue },
              { line: "Gross profit", now: now.profit, then: then.profit },
              { line: "Ad spend", now: now.spend, then: then.spend },
              {
                line: "Gross profit after ads",
                now: now.profit - now.spend,
                then: then.profit - then.spend,
              },
            ],
          },
    );
  }, [data, change, options.ad_return]);

  if (empty) return <EmptyState />;
  const difference = Math.round(then.profit - then.spend - (now.profit - now.spend));
  const untouched = FIELDS.every(({ key }) => change[key] === 0);
  return (
    <div className="flex h-full flex-col justify-between gap-1">
      <div>
        <div className="flex items-center justify-between">
          <p className="text-fg-2">Gross profit after ads</p>
          <button
            type="button"
            className="-mb-1.5 cursor-pointer rounded-control border border-line-strong px-3 py-1 text-xs text-fg-2 hover:bg-hover disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
            disabled={untouched}
            onClick={() => setChange(START)}
          >
            Reset
          </button>
        </div>
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-3xl font-medium" data-result>
            <NumberFlow
              value={Math.round(then.profit - then.spend)}
              locales="en-US"
              format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }}
            />
          </span>
          <span
            className={difference === 0 ? "text-fg-3" : difference > 0 ? "text-good" : "text-bad"}
            data-difference
          >
            {difference === 0
              ? "no change"
              : `${difference > 0 ? "+" : "−"}${format.number(Math.abs(difference), { style: "currency", decimals: 0 })}`}
          </span>
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6">
        {FIELDS.map(({ key, label, most, unit }) => (
          <Slider
            key={key}
            label={label}
            value={change[key]}
            min={-most}
            max={most}
            center={0}
            valueText={`${change[key] > 0 ? "+" : ""}${change[key]}${unit}`}
            onChange={(value) => setChange({ ...change, [key]: value })}
          />
        ))}
      </div>
      <p className="text-xs text-fg-3">
        Assumes {format.number(options.ad_return, { style: "currency", decimals: 2 })} of sales per
        extra ad dollar, and that prices don’t change demand.
      </p>
    </div>
  );
}
