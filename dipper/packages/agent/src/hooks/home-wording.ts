// Explain Home changes before they run. Keep private note text and link details out of the prompt.
import { fieldsOf, listed } from "@dipper/core";
import { COMPARES, HomeEdit, HomeRange, ruleText, type HomeAddition } from "@dipper/core/browser";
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

/** What the dates become, or nothing when the input leaves them as they are. */
function rangeWords(range: unknown): string | undefined {
  if (!Value.Check(HomeRange, range)) {
    return undefined;
  }
  const compared = COMPARES.find(({ value }) => value === range?.compare)?.label.toLowerCase();
  return `Sets its dates to ${ruleText(range)}, ${
    compared === undefined ? "with no comparison" : `compared with the ${compared}`
  }.`;
}

/** The wording for home.set. */
const homeWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const parts = [metricsWords(fields.get("metrics")), rangeWords(fields.get("range"))];
  return {
    question: "Change your Home?",
    effect: [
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
  number: "a number",
  component: "an app widget",
  note: "a Home note",
  ask: "an ask box",
  chats: "Conversations",
  tips: "Getting started",
  fresh: "Data freshness",
  recents: "Recent apps",
  work: "In progress",
  folder: "a folder",
};

const ACTIONS = {
  write: "Change the text of a Home note.",
  rename: "Change a name on Home only.",
  move: "Move or resize an item.",
  place: "Move or resize several items.",
  file: "Move a shortcut into a folder.",
  remove:
    "Remove an item. A removed Home note or folder loses its contents. Removing the last app or hub shortcut unpins it.",
  wallpaper: "Change your wallpaper or time of day.",
  window: "Save an app window’s size and position.",
  filter: "Change the filters on your widgets.",
  tidy: "Close gaps between your shortcuts and widgets.",
  reset:
    "Replace your pins, Home notes, filters and widgets with the current starting layout. You can’t undo this.",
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
    effect: count + [...new Set(details)].join(" "),
  };
};
const pulseWording: Worded = (input) => {
  const fields = fieldsOf(input);
  const mode = fields.get("mode");
  const metrics = fields.get("metrics");
  const period = fields.get("period");
  const parts: string[] = [];
  if (mode === "sync_home") {
    parts.push("Syncs your phone Pulse with your desktop Home numbers.");
  } else if (Array.isArray(metrics)) {
    const names = metrics.filter((each): each is string => typeof each === "string");
    parts.push(`Shows ${listed(names)} on your phone Pulse, in that order.`);
  } else if (mode === "custom") {
    parts.push("Switches your phone Pulse to its own custom metric list.");
  }
  if (period === "7d" || period === "30d") {
    parts.push(
      `Sets the default window to the last ${period === "7d" ? "7" : "30"} completed days.`,
    );
  }
  return {
    question: "Change your phone Pulse?",
    effect: [...parts, "Only you see it. Takes effect straight away."].join(" "),
  };
};

export const HOME_WORDINGS: Readonly<Record<string, Worded>> = {
  "home.set": homeWording,
  "home.layout.edit": layout,
  "home.starter.set": () => ({
    question: "Set the team’s starting Home?",
    effect: [
      "Copy your layout for new people and anyone who chooses Start over.",
      "Home notes, links, conversations, personal skills, window positions and filters stay private.",
    ].join(" "),
  }),
  "pulse.set": pulseWording,
};
