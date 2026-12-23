// Pieces the Data health page's cards share: the card with its heading, and a time written as
// "As of" writes one.
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Clock } from "../../data/clock.ts";
import { formatAsOf } from "../../data/as-of.ts";
import type { Load } from "../../data/load.ts";
import { Block } from "../../states/skeleton.tsx";
import { type Failed, Loaded } from "../../states/loaded.tsx";
import { CARD } from "../../components/card-style.ts";

/** Where the stack has no Dagster, load.list and run.history both fail with this code. Only
 * load.list does for a toolkit whose contract Dipper can't read. */
export const NOT_SET_UP = "not_set_up";

interface HealthCardProps {
  /** The card's heading, which also names its region. */
  readonly title: string;
  /** One line under the heading that says what the card lists. */
  readonly about: string;
  /** A control beside the heading, such as how far back the card looks. */
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}

export function HealthCard({ title, about, aside, children }: HealthCardProps): ReactNode {
  return (
    <section aria-label={title} className={cn(CARD, "flex flex-col gap-4 px-6 py-5")}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-[18px] font-semibold text-foreground">{title}</h2>
          <p className="text-[13px] text-fg-3">{about}</p>
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** A time as "9:00 AM" today, or "Nov 17, 12:00 AM" on another day. */
export function When({ at, clock }: { readonly at: string; readonly clock: Clock }): ReactNode {
  return (
    <time dateTime={at} className="whitespace-nowrap tabular-nums">
      {formatAsOf(at, clock.timezone, clock.now)}
    </time>
  );
}

/** One quiet line in place of a table: nothing to list, or nothing connected. */
export function Quiet({ children }: { readonly children: ReactNode }): ReactNode {
  return <p className="py-2 text-[13.5px] text-fg-2">{children}</p>;
}

const ROWS = ["first", "second", "third"];

/** A few rows' worth of gray bars, while a card loads. */
export function RowsSkeleton({ label }: { readonly label: string }): ReactNode {
  return (
    <div role="status" aria-label={label} className="flex flex-col divide-y">
      {ROWS.map((row) => (
        <div key={row} className="flex h-10 items-center gap-6">
          <Block className="h-3.5 w-40" />
          <Block className="h-3.5 w-24" />
          <Block className="h-3.5 w-28" />
        </div>
      ))}
    </div>
  );
}

interface ReadyProps<T> {
  readonly load: Load<T>;
  /** Unset until the client's time zone is known. */
  readonly clock: Clock | undefined;
  /** What the card lists, as its error and its skeleton name it, such as "the loads". */
  readonly what: string;
  /** What to show in place of the error for this failure, if anything. */
  readonly instead?: ((failure: Failed) => ReactNode) | undefined;
  readonly children: (value: T, clock: Clock) => ReactNode;
}

/** A card's content once it and the time zone have loaded, and its error or skeleton until then. */
export function Ready<T>({ load, clock, what, instead, children }: ReadyProps<T>): ReactNode {
  const skeleton = <RowsSkeleton label={`Loading ${what}`} />;
  return (
    <Loaded load={load} skeleton={skeleton} heading={`Couldn’t load ${what}.`} failed={instead}>
      {(value): ReactNode => (clock === undefined ? skeleton : children(value, clock))}
    </Loaded>
  );
}
