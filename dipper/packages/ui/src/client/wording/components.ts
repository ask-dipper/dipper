// What a page's cards, filters and driver trees say, at each level.
import { wording } from "@dipper/wording";

export const COMPONENTS = wording({
  // Splitting a node of a driver tree.
  findSplit: { text: { plain: "Find a way to split…", data: "Filter dimensions…" } },
  noSplits: {
    text: {
      plain: "There’s no way to split this metric.",
      data: "No dimensions available to split this metric.",
    },
  },
  noMatchingSplits: { text: { plain: "Nothing matches.", data: "No matching dimensions." } },
  splitBy: { text: { plain: "Split by", data: "Split by dimension" } },
  splitNode: {
    vars: { title: "string" },
    text: { plain: "Split {title}", data: "Split {title} by dimension" },
  },
  // A card whose number is gone.
  noField: {
    vars: { field: "string" },
    text: {
      plain: "This card’s number, {field}, isn’t in its data anymore.",
      data: "The dataset has no {field}.",
    },
  },
  noSegments: {
    text: {
      plain: "None of the segments work with this app’s data.",
      data: "No segments are available for this app’s datasets.",
    },
  },
  alertNeedsCondition: {
    text: {
      plain:
        "This doesn’t show one single number to set a limit on. Say in chat which one to watch, such as the newest.",
      data: "This dataset doesn’t return one row with a number, so a threshold has nothing to watch. Describe the condition in chat, such as the newest row.",
    },
  },
  customAlert: {
    vars: { measure: "string", dataset: "string", app: "string" },
    text: {
      plain:
        "Help me set a custom alert for {measure} ({dataset}) on {app}. Use the current filters and ask me about the condition and schedule before creating it.",
      data: "Help me set a custom alert for {measure} in the {dataset} dataset on {app}. Use the current filters and ask me about the condition and schedule before creating it.",
    },
  },
  // An alert's own page.
  checkInSql: {
    text: {
      plain: "Its condition is written as code.",
      technical: "Its condition is written in SQL.",
    },
  },
  measure: { text: { plain: "Number", data: "Measure" } },
  measures: { text: { plain: "Numbers", data: "Measures" } },
  // What a card's numbers were asked for with.
  queryCalculates: {
    text: {
      plain: "These numbers are also calculated or filtered further.",
      data: "The query also runs calculations or filters on these rows.",
    },
  },
  queryLimit: { text: { plain: "Shows at most", data: "Query limit" } },
});
