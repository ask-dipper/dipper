import { type ComponentProps } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";
import { getDate, getDaysInMonth, parseISO } from "date-fns";
import { PartyPopperIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

type Options = { goal: number; team: string; milestones: boolean };

export default function GoalTracker({ data, options, format }: ComponentProps<Options>) {
  const still = useReducedMotion();
  const sales = (data?.rows ?? []).map((row) => Number(row["sales.net_revenue"] ?? 0));
  const last = data?.rows.at(-1)?.["sales.happened_at.day"];
  if (typeof last !== "string") return <EmptyState />;

  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const money = (value: number) => format(value, revenue, { compact: true });
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

  // The last day is today, which isn't over: it counts toward the total, but not the pace.
  const today = parseISO(last);
  const total = sum(sales);
  const finished = sales.slice(0, -1);
  const pace =
    finished.length === 0 ? undefined : (sum(finished) / finished.length) * getDaysInMonth(today);
  const done = Math.min(100, (total / options.goal) * 100);
  const elapsed = (getDate(today) / getDaysInMonth(today)) * 100;

  const outlook = () => {
    if (done === 100) return { Icon: PartyPopperIcon, color: "good", says: "Goal reached." };
    if (pace === undefined)
      return {
        Icon: undefined,
        color: "accent",
        says: "It’s too early to tell where this will end.",
      };
    const over = pace >= options.goal;
    const gap = `${money(Math.abs(pace - options.goal))} ${over ? "over" : "short"}`;
    return {
      Icon: over ? TrendingUpIcon : TrendingDownIcon,
      color: over ? "good" : "bad",
      says: `On pace for ${money(pace)} this month, ${gap}.`,
    };
  };
  const { Icon, color, says } = outlook();

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div>
        <p className="text-fg-2">{options.team}</p>
        <p className="mt-1 text-3xl font-medium tabular-nums">
          {money(total)}{" "}
          <span className="text-base font-normal text-fg-3">of {money(options.goal)}</span>
        </p>
      </div>
      <div className="relative py-5 text-xs">
        <div
          className="h-3 overflow-hidden rounded-full"
          style={{ background: "var(--theme-border-strong)" }}
        >
          <motion.div
            className="h-full rounded-full"
            initial={still ? false : { width: 0 }}
            animate={{ width: `${done}%` }}
            transition={{ duration: still ? 0 : 0.6, ease: "easeOut" }}
            style={{ background: `var(--theme-${color})` }}
          />
        </div>
        {options.milestones
          ? [25, 50, 75].map((at) => (
              <span
                key={at}
                className="absolute bottom-0 -translate-x-1/2 text-fg-3"
                style={{ left: `${at}%` }}
              >
                {at}%
              </span>
            ))
          : null}
        <span
          className="absolute top-0 -translate-x-1/2 text-fg-2"
          style={{ left: `${Math.min(94, Math.max(6, elapsed))}%` }}
        >
          today
        </span>
        <div
          className="absolute top-4 h-5 w-px"
          style={{ left: `${elapsed}%`, background: "var(--theme-text)" }}
        />
      </div>
      <p className="flex items-center gap-2 text-fg-2" data-pace>
        {Icon === undefined ? null : <Icon className="size-4 shrink-0" />}
        {says}
      </p>
    </div>
  );
}
