// The data scientist's part of the Monday: a driver tree on a dashboard that splits last week's
// online net revenue into the numbers that made it. It looks like Dipper's own
// driver tree without its controls. Driver trees live on dashboards,
// so the picture is a dashboard, and the statistics check that tells a real change from an
// ordinary week is in the words beside it.
import { ArrowDownIcon, ArrowUpIcon, NetworkIcon, XIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { DRIVERS, type Driver } from "./data.ts";
import { CARD, H2, Ledes, Scene } from "./parts.tsx";
import { Signed } from "./team.tsx";

function Change({ change }: { readonly change: number }): ReactNode {
  const up = change >= 0;
  const Arrow = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
        up ? "bg-good-bg text-good" : "bg-bad-bg text-bad",
      )}
    >
      <Arrow aria-hidden="true" strokeWidth={2.75} className="size-3" />
      <span className="sr-only">{up ? "up" : "down"}</span>
      {Math.abs(change).toFixed(1)}%
    </span>
  );
}

/** One number in the tree. The one that explains the change most gets a water-blue edge. */
function Node({
  driver,
  main = false,
  className,
}: {
  readonly driver: Driver;
  readonly main?: boolean;
  readonly className?: string;
}): ReactNode {
  return (
    <div
      className={cn(
        "my-1.5 self-center rounded-control border bg-sunken px-3.5 py-3",
        main ? "border-water" : "border-transparent",
        className,
      )}
    >
      <p className="text-[12.5px] leading-tight font-medium text-pretty text-fg-2">{driver.name}</p>
      <p className="mt-1.5 text-[20px] leading-none font-bold tracking-[-0.02em] tabular-nums">
        {driver.value}
      </p>
      <div className="mt-2">
        <Change change={driver.change} />
      </div>
    </div>
  );
}

/** The sign between two numbers that multiply, where the parent's line meets its children's. */
function Times(): ReactNode {
  return (
    <span className="absolute top-1/2 left-1/2 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-line-strong bg-card text-fg-2">
      <XIcon aria-hidden="true" strokeWidth={2.5} className="size-3" />
    </span>
  );
}

const WIRE = "absolute border-line-strong";
const LIT = "absolute border-water";

/**
 * The lines from net revenue to orders and average order value. Rows share one height, so the
 * children's middles sit a third and five sixths of the way down. The path to orders is lit,
 * since that's where the change came from.
 */
function RootBranch(): ReactNode {
  return (
    <div aria-hidden="true" className="relative col-start-2 row-span-3 row-start-1">
      <span className={cn(LIT, "top-1/2 left-0 w-1/2 border-t-2")} />
      <span className={cn(LIT, "top-[33.333%] bottom-1/2 left-1/2 border-l-2")} />
      <span className={cn(LIT, "top-[33.333%] right-0 left-1/2 border-t-2")} />
      <span className={cn(WIRE, "top-1/2 bottom-[16.667%] left-1/2 border-l-2")} />
      <span className={cn(WIRE, "top-[83.333%] right-0 left-1/2 border-t-2")} />
      <Times />
    </div>
  );
}

/** The lines from orders to visits and conversion rate, a quarter and three quarters down. */
function OrdersBranch(): ReactNode {
  return (
    <div aria-hidden="true" className="relative col-start-4 row-span-2 row-start-1">
      <span className={cn(LIT, "top-1/2 left-0 w-1/2 border-t-2")} />
      <span className={cn(LIT, "top-1/2 bottom-1/4 left-1/2 border-l-2")} />
      <span className={cn(LIT, "top-3/4 right-0 left-1/2 border-t-2")} />
      <span className={cn(WIRE, "top-1/4 bottom-1/2 left-1/2 border-l-2")} />
      <span className={cn(WIRE, "top-1/4 right-0 left-1/2 border-t-2")} />
      <Times />
    </div>
  );
}

/**
 * The tree drawn left to right, for screens wide enough for three numbers side by side. Screen
 * readers get the outline below instead, which says the same thing in words.
 */
function Tree(): ReactNode {
  return (
    <div
      aria-hidden="true"
      className="hidden auto-rows-fr grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)_2rem_minmax(0,1fr)] sm:grid"
    >
      <Node driver={DRIVERS.revenue} className="col-start-1 row-span-3 row-start-1" />
      <RootBranch />
      <Node driver={DRIVERS.orders} className="col-start-3 row-span-2 row-start-1" />
      <Node driver={DRIVERS.aov} className="col-start-3 row-start-3" />
      <OrdersBranch />
      <Node driver={DRIVERS.visits} className="col-start-5 row-start-1" />
      <Node driver={DRIVERS.conversion} main className="col-start-5 row-start-2" />
    </div>
  );
}

/** One number in the outline, with the sum that makes it when it has one. */
function Line({
  driver,
  sum,
  main = false,
  children,
}: {
  readonly driver: Driver;
  readonly sum?: string;
  readonly main?: boolean;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <li>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_3.75rem] items-center gap-x-3 py-2.5">
        <span
          className={cn("text-[13px]", main && "font-semibold text-water-deep dark:text-water")}
        >
          {driver.name}
        </span>
        <span className="text-[14px] font-semibold tabular-nums">{driver.value}</span>
        <span className="text-right">
          <Change change={driver.change} />
        </span>
      </div>
      {sum === undefined ? null : (
        <p className="-mt-1 pb-2 text-[12.5px] text-fg-3">
          <span className="sr-only">{driver.name} </span>= {sum}
        </p>
      )}
      {children}
    </li>
  );
}

/**
 * The same tree as an outline: on a phone it's the picture, and on wider screens only screen
 * readers get it. Each level hangs off a rule, so it's clear which numbers multiply together.
 */
function Outline(): ReactNode {
  const NEST = "ml-1 border-l-2 border-line-faint pl-3";
  return (
    <ul className="sm:sr-only">
      <Line driver={DRIVERS.revenue} sum="Orders × Average order value">
        <ul className={NEST}>
          <Line driver={DRIVERS.orders} sum="Visits × Conversion rate">
            <ul className={NEST}>
              <Line driver={DRIVERS.visits} />
              <Line driver={DRIVERS.conversion} main />
            </ul>
          </Line>
          <Line driver={DRIVERS.aov} />
        </ul>
      </Line>
    </ul>
  );
}

export function Why(): ReactNode {
  const titleId = useId();
  return (
    <Scene id="why" titleId={titleId}>
      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
        <div className="lg:order-last">
          <Signed id="why" />
          <h2 id={titleId} className={cn(H2, "mt-6")}>
            Find out why a number moved
          </h2>
          <Ledes
            className="mt-5"
            text={[
              "Dipper can split revenue into the numbers behind it, like visits and conversion rate, and show which one moved.",
              "Ask why a number changed, and it checks whether the change is bigger than a normal week’s ups and downs before it answers.",
            ]}
          />
        </div>
        <div className={cn(CARD, "p-6 sm:p-8")}>
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-control bg-sunken text-fg-2">
              <NetworkIcon aria-hidden="true" className="size-4" />
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="text-[18px] leading-tight font-semibold tracking-[-0.02em]">
                Online revenue drivers
              </span>
              <span className="text-[12.5px] text-fg-3">Last week against the week before</span>
            </div>
          </div>
          <div className="mt-6">
            <Tree />
            <Outline />
          </div>
          <p className="mt-6 border-t border-line-faint pt-5 text-[14px] leading-relaxed text-pretty text-fg-2">
            <span className="font-semibold text-foreground">
              Most of the rise came from conversion rate.
            </span>{" "}
            The jump is bigger than its usual week-to-week swing, so it’s unlikely to be chance.
          </p>
        </div>
      </div>
    </Scene>
  );
}
