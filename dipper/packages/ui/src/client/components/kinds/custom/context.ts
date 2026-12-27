// What custom components need of the app they are on besides its page (page.ts): how to change its
// inputs, the draft's code, and the theme's chart colors, which their frames can't inherit.
import type { DraftView } from "@dipper/core/browser";
import { createContext, useContext } from "react";
import type { ChangeInput } from "../../../data/use-inputs.ts";

export interface CustomCards {
  /** A shared card in a saved answer belongs to a call, not to a published app. */
  readonly answer?: { conversation: string; call: string } | undefined;
  /** Changes one input, as the filter bar does. */
  readonly change: ChangeInput;
  /** The files the draft on the page changes. Unset on a published app. */
  readonly code?: DraftView["code"] | undefined;
  /** The chart colors for the mode the page is in, by their CSS variables. */
  readonly chart: Readonly<Record<string, string>>;
}

const NONE: CustomCards = { change: () => undefined, chart: {} };

const Context = createContext<CustomCards>(NONE);
export const CustomCardsProvider = Context.Provider;
export const useCustomCards = (): CustomCards => useContext(Context);
