// What every component and input on an app page shares: the app, the input values, the API, the
// theme's mapped colors, the day the client's weeks start on, the client's time zone, and the
// events its charts mark.
import type { App, DatasetResult, Event, ThemeResult, Weekday } from "@dipper/core/browser";
import { createContext, use } from "react";
import type { AppApi, Inputs } from "./api.ts";
import type { Gaps } from "./data/use-gaps.ts";
import type { Load } from "./data/load.ts";

export interface Page {
  readonly app: App;
  /** A single component on Home has its own heading and menu around it. */
  readonly embedded?: boolean;
  readonly inputs: Inputs;
  readonly api: AppApi;
  readonly slotMap: ThemeResult["colors"];
  readonly datasets: ReadonlyMap<string, Load<DatasetResult>>;
  /** Grouping for a saved chat result without an executable dataset. */
  readonly savedGrouping?: readonly string[] | undefined;
  readonly weekStart: Weekday;
  /** The client's time zone, which sets today, as in dataset.run. */
  readonly timezone: string;
  /** The events the page's charts over time mark. Unset while they load, or where there are none. */
  readonly events?: readonly Event[] | undefined;
  /** A sketch's gaps, by placeholder (data/use-gaps.ts). Unset while they load, or where there are none. */
  readonly gaps?: Gaps | undefined;
  /** Whether the person can edit the app, so a sketch offers to promote its components. */
  readonly canEdit?: boolean | undefined;
  /** The components a draft changed, which the page marks. Unset on a published app. */
  readonly changed?: ReadonlySet<string> | undefined;
}

const PageContext = createContext<Page | undefined>(undefined);
export const PageProvider = PageContext.Provider;

// A tile only subscribes to its own page. Subscribing to the whole grid as well would
// wake every chart each time any one dataset arrives.
const TileContext = createContext<Page | undefined>(undefined);
export const TilePageProvider = TileContext.Provider;

/** The summary editor also needs other cards' column labels when opened beside a tile. */
export function usePage(scope: "tile" | "app" = "tile"): Page {
  const page = (scope === "tile" ? use(TileContext) : undefined) ?? use(PageContext);
  if (page === undefined) {
    throw new Error("usePage needs a PageProvider.");
  }
  return page;
}
