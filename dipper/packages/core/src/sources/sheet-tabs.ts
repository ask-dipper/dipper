// What is Google Sheets' own about listing a connection's tables
// (concept/connectors.md#the-tables-of-a-connection). client.yaml names a tab by its ID, which a
// rename leaves as it was and which a person rarely knows, so Dipper Connectors' google_sheets_tabs job
// lists a spreadsheet's tabs. The job reads with the key of the connection Dipper names, reads no
// cells, and Dipper holds no Google key. Everything else about a tab is a table like any other
// (table-change.ts).
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { TableLookup } from "./table-option.ts";

const ID = /^[A-Za-z0-9_-]+$/u;

/** The spreadsheet's ID from the ID itself or from its pasted URL. */
function spreadsheetOf(given: string | undefined): string {
  const text = (given ?? "").trim();
  if (ID.test(text)) {
    return text;
  }
  const spreadsheetId = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/u.exec(text)?.[1];
  if (spreadsheetId === undefined) {
    throw new CommandError(
      "invalid_input",
      "Give the spreadsheet in from: its URL, or its ID, the part of the URL between /d/ and the next slash.",
    );
  }
  return spreadsheetId;
}

/** A tab as Dipper Connectors reports it. */
const Reported = Type.Array(Type.Object({ tab_id: Type.Integer(), title: Type.String() }));

/** A spreadsheet's tabs, each with the settings that list it as a table of the connection. */
export const sheetTabs: TableLookup = {
  job: "google_sheets_tabs",
  entry: "tabs",
  asking: (connection, from) => {
    const spreadsheetId = spreadsheetOf(from);
    return {
      settings: { connection, spreadsheet_id: spreadsheetId },
      where: `spreadsheet ${spreadsheetId}`,
    };
  },
  from: (settings) => {
    const id: unknown = settings["spreadsheet_id"];
    return typeof id === "string" ? id : undefined;
  },
  options: (found, { settings }) =>
    Value.Check(Reported, found)
      ? found.map(({ tab_id: tabId, title }) => ({
          title,
          settings: { spreadsheet_id: settings["spreadsheet_id"], tab_id: tabId },
        }))
      : undefined,
};
