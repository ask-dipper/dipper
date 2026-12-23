import { type ComponentProps } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";
import { motion } from "motion/react";
import { PartyPopperIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";

type Options = { goal: number; team: string; milestones: boolean };
export default function GoalTracker({ data, options, format }: ComponentProps<Options>) {
  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const period = data?.dates?.periods[0];
  if (data === undefined || data.rows.length === 0) return <EmptyState />;
  const total = data.rows.reduce((sum, row) => sum + Number(row["sales.net_revenue"] ?? 0), 0);
  const days = data.rows.length;
  const start = period?.first ?? "";
  const month = new Date(`${start === "" ? "2026-01-01" : start}T12:00:00`);
  const inMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const pace = (total / days) * inMonth;
  const done = total / options.goal;
  const expected = days / inMonth;
  const reached = done >= 1;
  const Icon = reached ? PartyPopperIcon : pace >= options.goal ? TrendingUpIcon : TrendingDownIcon;
  return (
    <div className="flex h-full flex-col justify-between gap-3 text-sm">
      <div>
        <p className="text-fg-2">{options.team}</p>
        <p className="mt-1 text-3xl font-medium tabular-nums">
          {format(total, revenue, { compact: true })}
          <span className="text-base font-normal text-fg-3">
            {" "}
            of {format(options.goal, revenue, { compact: true })}
          </span>
        </p>
      </div>
      <div className="relative py-5">
        <div className="h-3 overflow-hidden rounded-full bg-sunken">
          <motion.div
            className="h-full rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(100, done * 100)}%` }}
            transition={{ type: "spring", bounce: 0.2, duration: 0.9 }}
            style={{ background: pace >= options.goal ? "var(--theme-good)" : "var(--theme-bad)" }}
          />
        </div>
        {options.milestones
          ? [0.25, 0.5, 0.75].map((at) => (
              <span
                key={at}
                className="absolute bottom-0 -translate-x-1/2 text-xs text-fg-3"
                style={{ left: `${at * 100}%` }}
              >
                {at * 100}%
              </span>
            ))
          : null}
        <span
          className="absolute top-0 -translate-x-1/2 text-xs text-fg-2"
          style={{ left: `${Math.min(94, Math.max(6, expected * 100))}%` }}
        >
          today
        </span>
        <div
          className="absolute top-4 h-5 w-px"
          style={{ left: `${expected * 100}%`, background: "var(--theme-text)" }}
        />
      </div>
      <p className="flex items-center gap-2 text-fg-2" data-pace>
        <Icon className="size-4 shrink-0" />{" "}
        {reached
          ? "Goal reached."
          : `On pace for ${format(pace, revenue, { compact: true })} this month, ${format(Math.abs(pace - options.goal), revenue, { compact: true })} ${pace >= options.goal ? "over" : "short"}.`}
      </p>
    </div>
  );
}
