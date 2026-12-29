// What the chat's cards say, at each level: previews, results, and quoted numbers.
import { wording } from "@dipper/wording";

export const CHAT = wording({
  // A draft's definition, on its preview card.
  metricSql: { text: { plain: "How it’s worked out", data: "SQL" } },
  mart: { text: { plain: "Built from", technical: "Mart" } },
  table: { text: { plain: "Where it’s kept", data: "Table" } },
  key: { text: { plain: "What tells rows apart", data: "Key" } },
  // The column that tells a cube's rows apart, and what was counted of it.
  keyTested: {
    vars: { column: "string" },
    text: {
      plain: "{column}, checked to be different on every row",
      technical: "{column}, tested by dbt as unique",
    },
  },
  keyRepeats: {
    vars: { column: "string", rows: "string", values: "string" },
    critical: true,
    text: {
      plain:
        "{column} should be different on every row, but it repeats: {rows} rows share {values} values. The cube can’t be published until that’s fixed",
      data: "{column} repeats: {rows} rows hold {values} values, so the cube can’t be published with it",
      technical:
        "{column} repeats: {rows} rows hold {values} values, so the cube can’t be published with it",
      engineer:
        "{column} repeats: {rows} rows hold {values} values, so the cube can’t be published with it",
    },
  },
  keyWarning: {
    vars: { text: "string" },
    text: { plain: "{text}.", data: "Key {text}." },
  },
  // Rows a spreadsheet's new tab would start with.
  proposedData: { text: { plain: "Data to add", technical: "Proposed warehouse data" } },
  dataPreview: { text: { plain: "Data preview", technical: "Warehouse preview" } },
  checkingData: { text: { plain: "Checking the data…", technical: "Checking warehouse data…" } },
  sheetWelcome: {
    text: {
      plain:
        "Select cells to change a number or see how one is worked out. To add a tab with company data, say what to measure and how to split it, like “Monthly order value by channel for the last six complete months.”",
      technical:
        "Select cells to change an assumption or trace a formula. To add a warehouse tab, describe a metric and a breakdown, like “Monthly order value by channel for the last six complete months.”",
    },
  },
  // A number the answer quotes.
  onlyRow: {
    text: {
      plain: "The total, not split up.",
      data: "The query’s only row, with no split.",
    },
  },
  query: { text: { plain: "Shows", data: "Query" } },
  // What code worked out.
  functionResult: { text: { plain: "Result", technical: "Function result" } },
  draftFunction: { text: { plain: "Draft", technical: "Draft function" } },
  script: { text: { plain: "The code", technical: "The script" } },
  scriptLanguage: { text: { plain: "Code Dipper wrote", technical: "Python" } },
  byScript: {
    text: { plain: "Worked out by code Dipper wrote", technical: "Worked out by a script" },
  },
  customPreview: {
    text: {
      plain: "Ready to try beside the chat. Open the full page to review and publish it.",
      technical:
        "Interactive sandbox preview ready beside chat, or open full page to review and publish.",
    },
  },
  // What a connection's key allows, before someone enters it.
  mayChange: {
    critical: true,
    text: {
      plain: "Read, and make changes when a developer or an admin runs code that does",
      data: "Read, and make changes when a developer or an admin runs code that does",
      technical: "Read, and make changes from a function a developer or an admin runs",
      engineer: "Read, and make changes from a function a developer or an admin runs",
    },
  },
  sentAs: { text: { plain: "Sent in", technical: "Sent as" } },
  postReads: { text: { plain: "Searches at", technical: "A POST reads at" } },
});
