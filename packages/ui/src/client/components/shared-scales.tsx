// The scales an app's charts share (concept/apps.md#components): each chart whose y_axis names a
// scale reports the values it draws, and every chart in that scale draws on the range covering
// all of them, with the ends any of them sets. A chart outside a page, as in a chat answer, has
// no one to share with and fixes its own axis alone.
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { sharedDomain, type ScaleMember } from "../data/y-scale.ts";

/** One scale's charts, by the chart's id. */
type Members = Readonly<Record<string, ScaleMember>>;

/**
 * The page's scales. A chart watches its own scale only, so a report redraws the charts in that
 * scale and no others.
 */
interface Shared {
  readonly join: (scale: string, id: string, entry: ScaleMember) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly membersOf: (scale: string) => Members;
}

const SharedScales = createContext<Shared | undefined>(undefined);

const NO_MEMBERS: Members = {};

function sharedScales(): Shared {
  // Each scale's members are replaced, never changed, when a chart in it reports.
  const scales = new Map<string, Members>();
  const membersOf = (scale: string) => scales.get(scale) ?? NO_MEMBERS;
  const listeners = new Set<() => void>();
  const update = (scale: string, members: Members) => {
    scales.set(scale, members);
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    membersOf,
    join: (scale, id, entry) => {
      update(scale, { ...membersOf(scale), [id]: entry });
      return () => {
        const { [id]: _left, ...others } = membersOf(scale);
        update(scale, others);
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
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
  const subscribe = scale === undefined ? alone : (shared?.subscribe ?? alone);
  return useSyncExternalStore(subscribe, members, members);
}

/**
 * The chart's value axis, as its y_axis fixes it, from the values it draws. Undefined without a
 * y_axis, when the chart fits its own axis.
 */
export function useYDomain(
  id: string | undefined,
  entry: ScaleMember | undefined,
): [number, number] | undefined {
  const shared = useContext(SharedScales);
  const { scale, min, max } = entry ?? {};
  const { min: low, max: high } = entry?.extent ?? {};
  const members = useMembers(shared, scale);
  // Only join again when the numbers or the chart's place in the scale change.
  useEffect(() => {
    if (
      shared === undefined ||
      scale === undefined ||
      id === undefined ||
      low === undefined ||
      high === undefined
    ) {
      return undefined;
    }
    return shared.join(scale, id, { extent: { min: low, max: high }, min, max });
  }, [shared, scale, id, low, high, min, max]);
  return entry === undefined ? undefined : sharedDomain(entry, Object.values(members));
}
