// The Loads table's columns, in order, and how their cells look. Every row draws a cell for each,
// so the table, a connector's summary row, and a pipe's draft row agree on its width.

/**
 * Each column's heading and share of the table, in order. Source fits a long connector's name with
 * its History button or load count, and Last run fits a failed run's date and word.
 */
const COLUMNS = [
  { name: "Source", width: "30%" },
  { name: "How often", width: "21%" },
  { name: "Last run", width: "18%" },
  { name: "Next run", width: "11%" },
  { name: "Took", width: "6%", right: true },
  { name: "Avg", width: "6%", right: true },
] as const;

/** The column of Run now buttons, for a developer. Its heading is for screen readers only. */
const RUN_NOW = { name: "Run now", width: "8%", hidden: true } as const;

export type Column = (typeof COLUMNS)[number] | typeof RUN_NOW;
export type ColumnName = Column["name"];

/** The table's columns: with Run now for someone who may start loads. */
export const columnsOf = (runs: boolean): readonly Column[] =>
  runs ? [...COLUMNS, RUN_NOW] : COLUMNS;

/** A cell: every line 28px tall and from the top, so a row's values share one baseline. */
export const CELL = "py-2.5 pr-4 align-top leading-7 whitespace-nowrap";
export const NESTED_CELL = "py-2 pr-4 align-top leading-7 whitespace-nowrap";
export const NUMBER = `${CELL} text-right tabular-nums`;
export const NESTED_NUMBER = `${NESTED_CELL} text-right tabular-nums`;
