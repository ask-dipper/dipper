// What the Data & safety dialog of a custom app says (concept/custom-apps.md), at each level.
import { wording } from "@dipper/wording";

const ACCESS = "This app can only show and do what you’re allowed to.";
const ACCESS_TECHNICAL =
  "Every read and action is enforced by Dipper using your current role, groups, and scopes.";
const BOUNDARY =
  "Runs in a sealed-off space that can’t reach the internet. It can save what people enter in it, but Dipper asks you before it changes anything else.";
const BOUNDARY_TECHNICAL =
  "Runs in an isolated sandbox with external network blocked. Consequential Dipper commands always require confirmation in Dipper’s own dialog outside the app canvas.";

export const DATA_SAFETY = wording({
  access: {
    critical: true,
    text: { plain: ACCESS, data: ACCESS, technical: ACCESS_TECHNICAL, engineer: ACCESS_TECHNICAL },
  },
  reads: { text: { plain: "Company data it uses", technical: "Governed data reads" } },
  noReads: {
    text: {
      plain: "This app doesn’t use any company data.",
      technical: "No Cube datasets or ad-hoc query members declared.",
    },
  },
  storage: { text: { plain: "What it saves", technical: "App storage" } },
  preferences: {
    text: { plain: "Remembers your own settings", technical: "Personal preferences" },
  },
  preferencesOn: { text: { plain: "Yes, just for you", technical: "Enabled (per user)" } },
  preferencesOff: { text: { plain: "No", technical: "Off" } },
  noTables: {
    text: {
      plain: "It doesn’t save anything people share.",
      technical: "No shared operational tables declared.",
    },
  },
  // Who may change a table's entries. An app's owner's table takes admins' changes too.
  write: {
    vars: { who: "string" },
    text: {
      plain:
        "{who, select, viewers {Everyone using this app can edit} owner {The owner and admins can edit} other {Editors can edit}}",
      technical: "write: {who}",
    },
  },
  functions: { text: { plain: "Custom calculations", technical: "On-demand Python functions" } },
  noFunctions: { text: { plain: "None.", technical: "No Python functions declared." } },
  actions: {
    text: {
      plain: "Changes it can ask to make in Dipper",
      technical: "Permitted Dipper actions (host-confirmed)",
    },
  },
  noActions: { text: { plain: "None.", technical: "No Dipper write actions declared." } },
  "app.create": { text: { plain: "Create an app", technical: "app.create" } },
  "routine.create": { text: { plain: "Create a routine", technical: "routine.create" } },
  "dbt.draft": { text: { plain: "Draft a table", technical: "dbt.draft" } },
  "metric.draft": { text: { plain: "Draft a metric", technical: "metric.draft" } },
  boundary: {
    critical: true,
    text: {
      plain: BOUNDARY,
      data: BOUNDARY,
      technical: BOUNDARY_TECHNICAL,
      engineer: BOUNDARY_TECHNICAL,
    },
  },
});
