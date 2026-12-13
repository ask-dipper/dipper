// What the search box lists for a query (concept/interface.md, "Search"). With nothing typed:
// pinned apps, recently opened apps, the other apps, the hubs, then actions. With a query: the
// apps, hubs, metrics, and actions that match, best first, so Enter opens the best match. An app
// also matches by its components' titles, which app.list gives with each app.
import type { AppSummary, HubSummary, Metric, SkillSummary } from "@dipper/core/browser";
import type { ComponentType } from "react";
import { matchScore } from "../../data/name-score.ts";

/** Everything search looks through. data.ts loads it when the box first opens. */
export interface SearchData {
  readonly apps: readonly AppSummary[];
  /** The hubs the person can open. Without them, search lists none. */
  readonly hubs?: readonly HubSummary[];
  readonly metrics: readonly Metric[];
  /** The skills the person can run, with the chat. Search lists them as actions. */
  readonly skills: readonly SkillSummary[];
}

/** The ids of the person's pinned apps and of the apps they opened last, newest first. */
export interface Pins {
  readonly pinned: readonly string[];
  readonly recent: readonly string[];
}

/** Something search can do that isn't opening an app or a metric. */
export interface Action {
  readonly id: string;
  readonly title: string;
  readonly icon: ComponentType<{ className?: string }>;
  /** Other words that find it. */
  readonly aliases?: readonly string[];
  /** A line under the title, such as what a skill does. */
  readonly note?: string;
  /** The key that does the same from anywhere, such as "?". */
  readonly keys?: string;
  /** What the box asks before it runs, one at a time, such as a skill's inputs. */
  readonly inputs?: readonly ActionInput[];
  /** Runs it, with the answers to its inputs in their order, "" for one skipped. */
  readonly run: (answers?: readonly string[]) => void;
}

/** A question an action asks before it runs. A required one can't be skipped. */
export interface ActionInput {
  readonly prompt: string;
  readonly required: boolean;
}

export type Row =
  | { readonly kind: "app"; readonly app: AppSummary; readonly note?: string }
  | { readonly kind: "hub"; readonly hub: HubSummary }
  | { readonly kind: "metric"; readonly metric: Metric }
  | { readonly kind: "action"; readonly action: Action };

export interface Group {
  readonly heading: string;
  readonly rows: readonly Row[];
}

/** A match from a component's title counts a little less than one from the app's own. */
const COMPONENT_WEIGHT = 0.9;
/** The most rows a group shows for a query. More than this is a list to read, not a jump. */
const GROUP_LIMIT = 8;

interface Scored {
  readonly row: Row;
  readonly score: number;
}

/** The apps with these ids, in the ids' order. An id of an app the person can't see is skipped. */
function appsWith(apps: readonly AppSummary[], ids: readonly string[]): AppSummary[] {
  return [...new Set(ids)].flatMap((id) => apps.find((app) => app.id === id) ?? []);
}

function appRow(app: AppSummary, note = app.description): Row {
  return note === undefined ? { kind: "app", app } : { kind: "app", app, note };
}

function scoredApp(app: AppSummary, query: string): Scored {
  const own = matchScore(app.title, query);
  const [best] = app.components
    .map((title) => ({ title, score: matchScore(title, query) * COMPONENT_WEIGHT }))
    .toSorted((a, b) => b.score - a.score);
  if (best === undefined || best.score <= own) {
    return { row: appRow(app), score: own };
  }
  return { row: appRow(app, `Shows “${best.title}”`), score: best.score };
}

/** The rows that match, best first. Rows that match equally keep their order. */
function ranked(heading: string, scored: readonly Scored[]): { group: Group; best: number } {
  const matches = scored
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, GROUP_LIMIT);
  return { group: { heading, rows: matches.map(({ row }) => row) }, best: matches[0]?.score ?? 0 };
}

function matching(
  data: SearchData,
  pins: Pins,
  actions: readonly Action[],
  query: string,
): Group[] {
  // Pinned apps, then recent ones, win a tie.
  const first = appsWith(data.apps, [...pins.pinned, ...pins.recent]);
  const apps = [...first, ...data.apps.filter((app) => !first.includes(app))];
  const groups = [
    ranked(
      "Apps",
      apps.map((app) => scoredApp(app, query)),
    ),
    ranked(
      "Hubs",
      (data.hubs ?? []).map((hub) => ({
        row: { kind: "hub", hub },
        score: matchScore(hub.title, query),
      })),
    ),
    ranked(
      "Metrics",
      data.metrics.map((metric) => ({
        row: { kind: "metric", metric },
        score: matchScore(metric.title, query, metric.aliases),
      })),
    ),
    ranked(
      "Actions",
      actions.map((action) => ({
        row: { kind: "action", action },
        score: matchScore(action.title, query, action.aliases),
      })),
    ),
  ];
  return groups.toSorted((a, b) => b.best - a.best).map(({ group }) => group);
}

function browsing(data: SearchData, pins: Pins, actions: readonly Action[]): Group[] {
  const pinned = appsWith(data.apps, pins.pinned);
  const recent = appsWith(data.apps, pins.recent).filter((app) => !pinned.includes(app));
  const rest = data.apps.filter((app) => !pinned.includes(app) && !recent.includes(app));
  return [
    { heading: "Pinned", rows: pinned.map((app) => appRow(app)) },
    { heading: "Recently opened", rows: recent.map((app) => appRow(app)) },
    { heading: "Apps", rows: rest.map((app) => appRow(app)) },
    { heading: "Hubs", rows: (data.hubs ?? []).map((hub) => ({ kind: "hub", hub })) },
    { heading: "Actions", rows: actions.map((action) => ({ kind: "action", action })) },
  ];
}

interface Search {
  readonly data: SearchData;
  readonly pins: Pins;
  readonly actions: readonly Action[];
  readonly query: string;
}

/** The groups to list, in order, without the empty ones. The first row is the one Enter opens. */
export function searchResults({ data, pins, actions, query }: Search): Group[] {
  const groups =
    query.trim() === "" ? browsing(data, pins, actions) : matching(data, pins, actions, query);
  return groups.filter((group) => group.rows.length > 0);
}

/** A row's name, which tells it from every other row. */
export function rowKey(row: Row): string {
  switch (row.kind) {
    case "app":
      return `app:${row.app.id}`;
    case "hub":
      return `hub:${row.hub.id}`;
    case "metric":
      return `metric:${row.metric.name}`;
    case "action":
      return `action:${row.action.id}`;
  }
}
