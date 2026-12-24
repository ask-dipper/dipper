// The sources Dipper Connectors has a lookup job for
// (concept/connectors.md#the-tables-of-a-connection). A source's own part is one TableLookup, and
// LOOKUPS is the only list of them: a new source's lookup is one entry here.
import { sheetTabs } from "./sheet-tabs.ts";
import type { TableLookup } from "./table-option.ts";

/** Each source Dipper Connectors has a lookup job for, by the source's name in its library. */
export const LOOKUPS: Readonly<Record<string, TableLookup>> = { google_sheets: sheetTabs };
