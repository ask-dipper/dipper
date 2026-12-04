import { createContext } from "react";

/** Local extension: platform-resolved exact bounds, without padding or nice rounding. */
export const FixedDomains = createContext<Record<string, [number, number]>>({});
