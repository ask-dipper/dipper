import { createContext } from "react";

/** Local extension: platform-resolved exact bounds, without padding or nice rounding. */
export const FixedDomains = createContext<Record<string, [number, number]>>({});

/** Which of a scatter plot's axes are logarithmic. */
export interface LogAxesValue {
  readonly x: boolean;
  readonly y: boolean;
}

/** Local extension: a scatter plot's logarithmic axes. One on y takes its ends from FixedDomains. */
export const LogAxes = createContext<LogAxesValue>({ x: false, y: false });
