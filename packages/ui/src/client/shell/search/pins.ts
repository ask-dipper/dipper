// The person's pinned apps and the apps they opened last, which search lists first. Both are empty
// until a <PinsProvider> hands down real ones, as the shell does from data/pins.ts:
//
//   <PinsProvider value={{ pinned: ["weekly-sales"], recent: ["returns"] }}>…</PinsProvider>
import { createContext, useContext } from "react";
import type { Pins } from "./results.ts";

const NO_PINS: Pins = { pinned: [], recent: [] };

const PinsContext = createContext<Pins>(NO_PINS);
export const PinsProvider = PinsContext.Provider;

export function usePins(): Pins {
  return useContext(PinsContext);
}
