// What the ask box's @ menu lists (concept/chat.md#mentions): on an app, its components first, then
// the apps, hubs, metrics, and pages the person can open, each narrowed by what is typed after the
// @. A pick becomes a chip, sent as a tag the agent reads as an exact choice.
import { MENTION_PAGES, type MentionKind } from "@dipper/core/browser";
import type { Places, Named } from "./chat-catalog.ts";
export type { Named, Places } from "./chat-catalog.ts";
import type { Metrics } from "../components/metric-card.tsx";
import type { Mentionable } from "./mentions.ts";
import { areaOf, areaTitle } from "../data/metric-area.ts";

/** One row of the @ menu: what it names, and the word for its kind, with a metric's area. */
export interface AtOption {
  readonly kind: MentionKind;
  readonly id: string;
  readonly title: string;
  readonly note: string;
}

/** The most rows each kind but components shows, so a long list of apps leaves room for the rest. */
const PER_KIND = 5;

const NOTES: Readonly<Record<MentionKind, string>> = {
  note: "Context note",
  context: "Object",
  component: "On this page",
  app: "App",
  hub: "Hub",
  metric: "Metric",
  page: "Page",
};

/**
 * Whether the title or the ID holds what was typed. A metric's ID starts with its cube's name,
 * such as sales.returns, so it is matched by its title alone.
 */
const matches = (typed: string, kind: MentionKind) => {
  const wanted = typed.toLowerCase();
  return ({ id, title }: Named): boolean =>
    title.toLowerCase().includes(wanted) ||
    (kind !== "metric" && id.toLowerCase().includes(wanted));
};

/** The line under a row's title. A metric's says where it is from, such as "Metric in Sales". */
const noteOf = (kind: MentionKind, id: string): string =>
  kind === "metric" ? `${NOTES[kind]} in ${areaTitle(areaOf({ name: id }))}` : NOTES[kind];

/** What the menu reads from. */
export interface AtSources {
  readonly components: readonly Mentionable[];
  readonly places: Places;
  readonly metrics: Metrics;
}

/** The rows for what was typed after the @: components first, then up to five of each other kind. */
export function atOptions({ components, places, metrics }: AtSources, typed: string): AtOption[] {
  const rows = (kind: MentionKind, items: readonly Named[], most = PER_KIND): AtOption[] =>
    items
      .filter(matches(typed, kind))
      .slice(0, most)
      .map(({ id, title }) => ({ kind, id, title, note: noteOf(kind, id) }));
  const metricList = [...metrics.values()].map(({ name, title }) => ({ id: name, title }));
  return [
    ...rows("component", components, components.length),
    ...rows("note", places.notes ?? []),
    ...rows("app", places.apps),
    ...rows("hub", places.hubs),
    ...rows("metric", metricList),
    ...rows("context", places.objects ?? []),
    ...rows("page", MENTION_PAGES),
  ];
}
