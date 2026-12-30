// How old one load's data can get at one item of the lineage, by the clock and not only by how often
// each step runs: a build an hour before the load it reads waits a day longer than one an hour after
// (concept/data-stack.md#refresh-rules). It adds nothing for how long loads and builds take.
import { DAY_MS, MINUTE_MS } from "../schedule/local-time.ts";

/** The longest wait between refreshes, in minutes. Undefined where nobody can say. */
export type Pace = number | undefined;

/** The most starts of one load looked at. A busier one's repeat by the week after that. */
export const MOST_STARTS = 2100;

/** When something happens, in milliseconds and in order. Empty where only its pace is known. */
export interface Times {
  readonly pace: Pace;
  readonly at: readonly number[];
}

/** When a model with a rule is due, and the load it follows, when it follows just one. */
export interface DueTimes extends Times {
  readonly follows?: string | undefined;
}

/** From when the data an item holds at an instant is: by its oldest path and by its newest. */
type Held = (at: number) => { readonly oldest: number; readonly newest: number } | undefined;

/** One way a load's data gets to an item, or several joined. */
export interface Route {
  readonly held: Held | undefined;
  /** Each rule whose times change what the item holds. */
  readonly dues: ReadonlySet<Times>;
  /** The most it can lag where the times aren't known: each wait on the way, one after another. */
  readonly bound: Pace;
  /** The rules on the way, for each path. Two that differ can hold two ages. */
  readonly chains: ReadonlySet<string>;
}

const WEEK_MS = 7 * DAY_MS;
/** A load's data is in just after it starts, so a build at the same minute doesn't have it. */
const IN = 1;

/** The last of the times no later than an instant. */
function lastBy({ at }: Times, instant: number): number | undefined {
  const end = at.at(-1);
  if (end === undefined) {
    return undefined;
  }
  const weeks =
    at.length >= MOST_STARTS && instant > end ? Math.ceil((instant - end) / WEEK_MS) : 0;
  const wanted = instant - weeks * WEEK_MS;
  let [low, high] = [0, at.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((at[middle] ?? Infinity) <= wanted) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const found = at[low - 1];
  return found === undefined ? undefined : found + weeks * WEEK_MS;
}

/** The load's own table: each start replaces what it held. */
export function routeOf(load: Times): Route {
  return {
    held:
      load.at.length === 0
        ? undefined
        : (instant) => {
            const start = lastBy(load, instant - IN);
            return start === undefined ? undefined : { oldest: start, newest: start };
          },
    dues: new Set(),
    bound: load.pace,
    chains: new Set([""]),
  };
}

/** When a rule that follows loads is due, given when the last of them starts. */
export const dueOnce = (start: number): number => start + IN;

const plus = (one: Pace, other: Pace): Pace =>
  one === undefined || other === undefined ? undefined : one + other;

/** The data waits at a model with a rule until it is next due. */
export function heldAt(
  route: Route,
  { load, node, due }: { readonly load: string; readonly node: string; readonly due: DueTimes },
): Route {
  const { held, bound, chains } = route;
  // A model due after this very load holds each refresh as soon as the load's own table does.
  const isOwn = due.follows === load && chains.size === 1 && chains.has("");
  return {
    held:
      held === undefined || due.at.length === 0
        ? undefined
        : (instant) => {
            const last = lastBy(due, instant);
            return last === undefined ? undefined : held(last);
          },
    dues: new Set([due]),
    bound: isOwn ? due.pace : plus(bound, due.pace),
    chains: isOwn ? chains : new Set([...chains].map((chain) => `${chain}>${node}`)),
  };
}

/** Two routes into one item, which then reads both. */
export function joinedRoutes(one: Route, other: Route): Route {
  const [first, second] = [one.held, other.held];
  return {
    held:
      first === undefined || second === undefined
        ? undefined
        : first === second
          ? first
          : (instant) => {
              const [left, right] = [first(instant), second(instant)];
              return left === undefined || right === undefined
                ? undefined
                : {
                    oldest: Math.min(left.oldest, right.oldest),
                    newest: Math.max(left.newest, right.newest),
                  };
            },
    dues: new Set([...one.dues, ...other.dues]),
    bound:
      one.bound === undefined || other.bound === undefined
        ? undefined
        : Math.max(one.bound, other.bound),
    chains: new Set([...one.chains, ...other.chains]),
  };
}

export interface Age {
  /** How old the oldest of the data gets, in minutes. */
  readonly age: Pace;
  /** Whether it holds the load's data at two ages, for a while or always. */
  readonly mixed: boolean;
}

const minutes = (from: number, to: number): number => Math.ceil((to - from) / MINUTE_MS);

const hasTwoAges = (held: ReturnType<Held>): boolean =>
  held !== undefined && held.oldest !== held.newest;

/** How old the route's data gets, looking just before and just after each time it changes. */
export function ageOf({ held, dues, bound, chains }: Route, pace: Pace): Age {
  if (dues.size === 0 || held === undefined || pace === undefined) {
    return { age: bound, mixed: chains.size > 1 };
  }
  const changes = [...dues].flatMap(({ at }) => at);
  const waits = changes.flatMap((due) => {
    const before = held(due - 1);
    return before === undefined ? [] : [minutes(before.oldest, due - 1)];
  });
  return waits.length === 0
    ? { age: bound, mixed: chains.size > 1 }
    : {
        age: waits.reduce((most, wait) => Math.max(most, wait), pace),
        mixed: changes.some((due) => hasTwoAges(held(due - 1)) || hasTwoAges(held(due))),
      };
}
