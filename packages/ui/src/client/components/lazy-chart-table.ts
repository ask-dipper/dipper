import { lazy } from "react";

/** Only an oversized chart needs the table renderer. The tile's boundary waits for it. */
export const ChartTable = lazy(async () => ({
  default: (await import("./chart-table.tsx")).ChartTable,
}));
