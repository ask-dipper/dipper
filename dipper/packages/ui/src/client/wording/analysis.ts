// What a notebook's steps say, at each level (concept/analyses.md).
import { wording } from "@dipper/wording";

const UNCHECKED =
  "This is what the last run returned. Numbers worked out from other tables or with code aren’t checked like your metrics.";
const UNCHECKED_TECHNICAL =
  "This is what the last run returned. Numbers from warehouse tables and Python aren’t checked like your metrics.";

export const ANALYSIS = wording({
  unchecked: {
    critical: true,
    text: {
      plain: UNCHECKED,
      data: UNCHECKED,
      technical: UNCHECKED_TECHNICAL,
      engineer: UNCHECKED_TECHNICAL,
    },
  },
  cube: { text: { plain: "Metrics" } },
  warehouse: {
    text: {
      plain: "Look up company data",
      data: "SQL on company tables",
      technical: "SQL on warehouse tables",
    },
  },
  derived: { text: { plain: "Work with the steps above", data: "SQL on the steps above" } },
  python: { text: { plain: "Custom code", technical: "Python" } },
  function: { text: { plain: "Saved custom code", technical: "Function" } },
  needsStep: {
    text: { plain: "The code needs a step to read", technical: "Python needs a step to read" },
  },
  saveFunction: { text: { plain: "Save this code to use again", technical: "Save as a function" } },
});
