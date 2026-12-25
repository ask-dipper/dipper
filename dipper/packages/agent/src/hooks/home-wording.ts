// Explain Home changes before they run. Keep private note text and link details out of the prompt.
import { DEFAULT_HOME_DAYS, fieldsOf, listed } from "@dipper/core";
import { HomeEdit, type HomeAddition } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Worded } from "./approval.ts";

/** What the metrics become, or nothing when the input leaves them as they are. */
function metricsWords(metrics: unknown): string | undefined {
  if (metrics === null) {
    return "Shows the team’s starting numbers again.";
  }
  return Array.isArray(metrics)
    ? `Shows ${listed(metrics.filter((each) => typeof each === "string"))}, in that order.`
    : undefined;
}

/** What the days become, or nothing when the input leaves them as they are. */
function rangeWords(range: unknown): string | undefined {
  if (range === null) {
    return `Covers the last ${String(DEFAULT_HOME_DAYS)} completed days again.`;
  }
  const fields = fieldsOf(range);
  if (fields.size === 0) {
    return undefined;
  }
  const [unit, count] = [String(fields.get("unit")), String(fields.get("count"))];
  const current = fields.get("current") === true ? ` and this ${unit} so far` : "";
  return `Covers the last ${count} completed ${unit}s${current}.`;
}

/** The wording for home.set. */
const homeWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const parts = [metricsWords(fields.get("metrics")), rangeWords(fields.get("range"))];
  return {
    question: "Change your Home?",
    allowing: [
      ...parts.filter((part) => part !== undefined),
      "Only you see it. Takes effect straight away.",
    ].join(" "),
  };
};

const ITEMS: Record<HomeAddition["kind"], string> = {
  app: "an app shortcut",
  hub: "a hub shortcut",
  chat: "a conversation shortcut",
  skill: "a skill shortcut",
  link: "a link",
  metric: "a metric shortcut",
  number: "a number",
  component: "an app widget",
  note: "a note",
  bird: "the bird",
  ask: "an ask box",
  chats: "Conversations",
  tips: "Did you know?",
  fresh: "Data freshness",
  recents: "Recent apps",
  folder: "a folder",
};

const ACTIONS = {
  write: "Change the text of a note.",
  rename: "Change a name on Home only.",
  move: "Move or resize an item.",
  place: "Move or resize several items.",
  file: "Move a shortcut into a folder.",
  remove:
    "Remove an item. A removed note or folder loses its contents. Removing the last app or hub shortcut unpins it.",
  wallpaper: "Change your wallpaper or time of day.",
  window: "Save an app window’s size and position.",
  filter: "Change the filters on your widgets.",
  tidy: "Close gaps between your shortcuts and widgets.",
  reset:
    "Replace your pins, notes, filters and widgets with the current starting layout. You can’t undo this.",
} as const;
const changes = Type.Array(HomeEdit, { minItems: 1 });
const layout: Worded = (input) => {
  const edits = fieldsOf(input).get("changes");
  if (!Value.Check(changes, edits)) {
    return undefined;
  }
  const resetting = edits.some(({ op }) => op === "reset");
  const details = edits.map((edit) =>
    edit.op === "add" ? `Add ${ITEMS[edit.item.kind]}.` : ACTIONS[edit.op],
  );
  const count = edits.length > 1 ? `Apply ${String(edits.length)} changes. ` : "";
  return {
    question: resetting ? "Start over on Home?" : "Change your Home layout?",
    allowing: count + [...new Set(details)].join(" "),
  };
};
export const HOME_WORDINGS: Readonly<Record<string, Worded>> = {
  "home.set": homeWording,
  "home.layout.edit": layout,
  "home.starter.set": () => ({
    question: "Set the team’s starting Home?",
    allowing: [
      "Copy your layout for new people and anyone who chooses Start over.",
      "Personal notes, links, conversations, personal skills, window positions and filters stay private.",
    ].join(" "),
  }),
};
