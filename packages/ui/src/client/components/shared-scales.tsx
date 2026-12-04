// The scales an app's charts share (concept/apps.md#components): each chart whose y_axis names a
// scale reports the values it draws, and every chart in that scale draws on the range covering
// all of them, with the ends any of them sets. A chart outside a page, as in a chat answer, has
// no one to share with and fixes its own axis alone.
import type { YAxis } from "@dipper/core/browser";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Extent } from "../data/combo-axes.ts";
import { fixedDomain, unionOf, type Ends } from "../data/y-scale.ts";

/** What one chart in a scale reports: the values it draws, and the ends it sets. */
interface Entry {
  readonly extent: Extent;
  readonly ends: Ends;
}

/** One scale's charts, by the chart's id. */
type Members = Readonly<Record<string, Entry>>;

type Report = (scale: string, id: string, entry: Entry | undefined) => void;

/**
 * The page's scales. A chart watches its own scale only, so a report redraws the charts in that
 * scale and no others.
 */
interface Shared {
  readonly report: Report;
  readonly subscribe: (listener: () => void) => () => void;
  readonly membersOf: (scale: string) => Members;
}

const SharedScales = createContext<Shared | undefined>(undefined);

/** An entry as one list of numbers, to compare two by. */
const numbersOf = (entry: Entry | undefined): (number | undefined)[] =>
  entry === undefined
    ? []
    : [entry.extent.min, entry.extent.max, entry.ends.min ?? NaN, entry.ends.max ?? NaN];

const same = (a: Entry | undefined, b: Entry | undefined): boolean => {
  const [left, right] = [numbersOf(a), numbersOf(b)];
  return left.length === right.length && left.every((value, i) => Object.is(value, right[i]));
};

const NO_MEMBERS: Members = {};

function sharedScales(): Shared {
  // Each scale's members are replaced, never changed, when a chart in it reports.
  let scales: Readonly<Record<string, Members>> = {};
  const listeners = new Set<() => void>();
  return {
    report: (scale, id, entry) => {
      const members = scales[scale] ?? NO_MEMBERS;
      if (same(members[id], entry)) {
        return;
      }
      const { [id]: _left, ...others } = members;
      scales = { ...scales, [scale]: entry === undefined ? others : { ...others, [id]: entry } };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    membersOf: (scale) => scales[scale] ?? NO_MEMBERS,
  };
}

/** Lets the charts in it share scales: an app's page. */
export function SharedScalesProvider({ children }: { children: ReactNode }): ReactNode {
  const [shared] = useState(sharedScales);
  return <SharedScales.Provider value={shared}>{children}</SharedScales.Provider>;
}

const alone = (): (() => void) => () => undefined;

/** The other charts in the chart's scale, which it redraws when they change. */
function useMembers(shared: Shared | undefined, scale: string | undefined): Members {
  const members = () =>
    shared === undefined || scale === undefined ? NO_MEMBERS : shared.membersOf(scale);
  return useSyncExternalStore(shared?.subscribe ?? alone, members, members);
}

/** The first of these ends that is set: the charts in a scale set each end alike, or only one. */
const firstSet = (values: readonly (number | undefined)[]): number | undefined =>
  values.find((value) => value !== undefined);

/**
 * The chart's value axis, as its y_axis fixes it, from the values it draws. Undefined without a
 * y_axis, when the chart fits its own axis.
 */
export function useYDomain(
  id: string | undefined,
  axis: YAxis | undefined,
  extent: Extent,
): [number, number] | undefined {
  const shared = useContext(SharedScales);
  const report = shared?.report;
  const scale = axis?.scale;
  const members = Object.values(useMembers(shared, scale));
  const { min, max } = axis ?? {};
  const { min: low, max: high } = extent;
  useEffect(() => {
    if (report === undefined || scale === undefined || id === undefined) {
      return undefined;
    }
    report(scale, id, { extent: { min: low, max: high }, ends: { min, max } });
    return () => {
      report(scale, id, undefined);
    };
  }, [report, scale, id, low, high, min, max]);
  if (axis === undefined) {
    return undefined;
  }
  const all = [{ extent, ends: { min, max } }, ...members];
  return fixedDomain(unionOf(all.map((entry) => entry.extent)), {
    min: firstSet(all.map(({ ends }) => ends.min)),
    max: firstSet(all.map(({ ends }) => ends.max)),
  });
}
