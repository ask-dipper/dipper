// The published app and its filter bar agree in a Home window and on the page it opens.
import {
  inputLabel,
  listed,
  tabInputs,
  type App,
  type Filters,
  type HubTab,
  type LiveHub,
  type Weekday,
} from "@dipper/core/browser";
import { useMemo, type ReactNode } from "react";
import type { InputState } from "../app-view/app-view.tsx";
import { useInputs, type LocalInputs } from "../data/use-inputs.ts";
import { StaleChoice } from "../inputs/input-bar.tsx";

const NO_FILTERS: Filters = {};

export interface HubSelection {
  readonly hub: LiveHub;
  readonly tab: HubTab;
}

function Unbound({ hub, tab }: HubSelection): ReactNode {
  const labels = tab.unbound.map((name) => {
    const filter = hub.filters?.[name];
    return filter === undefined ? name : inputLabel(name, filter);
  });
  return (
    <p className="self-center text-caption text-fg-3">
      {listed(labels)} {labels.length === 1 ? "doesn’t" : "don’t"} apply to this tab.
    </p>
  );
}

export function usePublishedView(
  app: App,
  weekStart: Weekday,
  selection?: HubSelection,
  local?: LocalInputs,
): { app: App; state: InputState; params: URLSearchParams } {
  const { hub, tab } = selection ?? {};
  const filters = hub?.filters ?? NO_FILTERS;
  const mapped = useMemo(
    () => (tab ? tabInputs(app, filters, tab, weekStart) : undefined),
    [app, filters, tab, weekStart],
  );
  const {
    inputs: chosen,
    change,
    apply,
    params,
  } = useInputs(mapped?.shape ?? app, weekStart, local);
  const inPage = local === undefined;
  const state = useMemo<InputState>(() => {
    if (!mapped || !hub || !tab) {
      return { inputs: chosen, change, apply };
    }
    const inputs = mapped.valuesOf(chosen);
    const stale =
      inPage &&
      Object.keys(mapped.app.inputs ?? {}).some((name) => {
        const key = mapped.urlName(name);
        // An older link may still spell a renamed filter with the app's own name.
        if (key !== name && params.has(name) && !Object.hasOwn(filters, name)) {
          return true;
        }
        if (tab.inputs[key] === name && app.inputs?.[name]?.locked === true) {
          return false;
        }
        return params.has(key) && (!Object.hasOwn(chosen, key) || inputs[name] !== chosen[key]);
      });
    return {
      inputs,
      change: (name, value, options) => {
        change(mapped.urlName(name), value, options);
      },
      apply,
      hub: { id: hub.id, title: hub.title },
      notes: (
        <>
          {stale ? <StaleChoice /> : null}
          {tab.unbound.length ? <Unbound hub={hub} tab={tab} /> : null}
        </>
      ),
    };
  }, [app, mapped, hub, filters, tab, chosen, change, apply, params, inPage]);
  return { app: mapped?.app ?? app, state, params };
}
