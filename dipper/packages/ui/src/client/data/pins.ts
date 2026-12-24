// The person's pinned apps and the apps they opened lately (concept/interface.md#home), loaded once
// for each Api and shared by everything that shows them: Home, search, and the menus that pin and
// unpin. A reader that changes a pin hands the store what pin.add or pin.remove returned:
//
//   const pins = usePins(api);
//   pins.setPinned(await api.pinApp(app.id)); // or: await pins.unpin(app.id)
//
// Without a database behind the server both commands fail with `not_set_up`, and the lists stay
// empty for search while Home shows the apps the person can open. Both load again after the agent
// changes something.
import type { PinnedApp, RecentApp } from "@dipper/core/browser";
import { useEffect, useMemo, useRef } from "react";
import type { Api } from "../api.ts";
import { useWrites } from "./change-signal.ts";
import { LOADING, listOf, settle, type Load } from "./load.ts";
import { store } from "./store.ts";

export type PinsApi = Pick<Api, "listPins" | "recentApps" | "unpinApp">;

export interface PinsState {
  /** In the order the person pinned them. */
  readonly pinned: Load<readonly PinnedApp[]>;
  /** Most recent first. */
  readonly recent: Load<readonly RecentApp[]>;
}

export interface Pins extends PinsState {
  /** Loads both lists again, showing the old ones until the answers come. */
  readonly refresh: () => void;
  /** Takes the pins that pin.add or pin.remove returned. */
  readonly setPinned: (pinned: readonly PinnedApp[]) => void;
  /** Unpins the app and takes the pins pin.remove returns. Rejects with the command's error. */
  readonly unpin: (app: string) => Promise<void>;
}

interface PinsStore {
  /** The lists now, as a hook that follows them. */
  readonly use: () => PinsState;
  /** Loads both lists initially, on a visit to Home, or on a new write observed by any reader. */
  readonly observe: (writes: number, visit: boolean) => void;
  readonly refresh: Pins["refresh"];
  readonly setPinned: Pins["setPinned"];
  readonly unpin: Pins["unpin"];
}

function pinsStore(api: PinsApi): PinsStore {
  const state = store<PinsState>({ pinned: LOADING, recent: LOADING });
  /** Counts changes to each list, so a slower earlier answer never replaces a newer one. */
  const version = { pinned: 0, recent: 0 };
  let observed: number | undefined;
  let loading = false;
  let pending = false;

  const set = (change: Partial<PinsState>): void => {
    state.set({ ...state.get(), ...change });
  };
  const loadPinned = async (): Promise<void> => {
    const asked = ++version.pinned;
    const pinned = await settle(api.listPins());
    if (asked === version.pinned) {
      set({ pinned });
    }
  };
  const loadRecent = async (): Promise<void> => {
    const asked = ++version.recent;
    const recent = await settle(api.recentApps());
    if (asked === version.recent) {
      set({ recent });
    }
  };
  const refresh = (): void => {
    if (loading) {
      pending = true;
      return;
    }
    loading = true;
    void Promise.all([loadPinned(), loadRecent()]).finally(() => {
      loading = false;
      if (pending) {
        pending = false;
        refresh();
      }
    });
  };
  const setPinned = (pinned: readonly PinnedApp[]): void => {
    version.pinned += 1;
    set({ pinned: { state: "loaded", value: pinned } });
  };
  return {
    use: state.use,
    observe: (writes, visit) => {
      if (visit || observed !== writes) {
        observed = writes;
        refresh();
      }
    },
    refresh,
    setPinned,
    unpin: async (app) => {
      setPinned(await api.unpinApp(app));
    },
  };
}

const stores = new WeakMap<PinsApi, PinsStore>();

function storeFor(api: PinsApi): PinsStore {
  const known = stores.get(api);
  if (known !== undefined) {
    return known;
  }
  const pins = pinsStore(api);
  stores.set(api, pins);
  return pins;
}

/** The person's pins and recent apps, shared by every reader of the same Api. */
export function usePins(api: PinsApi, { refreshOnMount = false } = {}): Pins {
  const pins = storeFor(api);
  const state = pins.use();
  // Several readers can observe the same change. The shared store refreshes once.
  const writes = useWrites();
  const previous = useRef<PinsStore | undefined>(undefined);
  useEffect(() => {
    // A visit and the very first read can coincide. Start just one read for both.
    pins.observe(writes, refreshOnMount && previous.current !== pins);
    previous.current = pins;
  }, [pins, writes, refreshOnMount]);
  return useMemo(
    () => ({
      ...state,
      refresh: pins.refresh,
      setPinned: pins.setPinned,
      unpin: pins.unpin,
    }),
    [state, pins],
  );
}

/** The ids search lists first. A list that hasn't loaded, or failed, is empty. */
export function pinIds(pins: PinsState): {
  readonly pinned: readonly string[];
  readonly recent: readonly string[];
} {
  return {
    // A hub's id may be an app's too, so a hub's pin never counts for the app.
    pinned: listOf(pins.pinned).flatMap(({ id, kind }) => (kind === undefined ? [id] : [])),
    recent: listOf(pins.recent).map(({ id }) => id),
  };
}

/** The ids of the hubs the person pinned. */
export function pinnedHubs(pins: PinsState): readonly string[] {
  return listOf(pins.pinned).flatMap(({ id, kind }) => (kind === "hub" ? [id] : []));
}

/** Menus need a confirmed pin list. An unavailable list cannot safely offer either action. */
export function menuPins(
  pins: PinsState,
): { apps: ReadonlySet<string>; hubs: ReadonlySet<string> } | undefined {
  return pins.pinned.state === "loaded"
    ? { apps: new Set(pinIds(pins).pinned), hubs: new Set(pinnedHubs(pins)) }
    : undefined;
}
