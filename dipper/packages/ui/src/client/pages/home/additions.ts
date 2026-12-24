// What Add offers: everything this visitor may put on Home, by kind, and how a search narrows it.
import { canBeOnHome, matchScore, type HomeAddition, type Metric } from "@dipper/core/browser";
import {
  ChartLineIcon,
  ClockIcon,
  FolderIcon,
  GlobeIcon,
  HistoryIcon,
  LightbulbIcon,
  MessageCircleIcon,
  StickyNoteIcon,
  type LucideIcon,
} from "lucide-react";
import { skillTitle } from "../../chat/skills.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { useDesk, WIDGET_NAMES } from "./desk.ts";
import type { AddSection } from "./surfaces.ts";

type Unplaced<T> = T extends { id: string } ? Omit<T, "id"> : never;
export interface Entry {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  /** What to add. Left out for Link, which asks for an address first. */
  readonly item?: Unplaced<HomeAddition>;
  readonly Icon?: LucideIcon;
  /** Other words that find it. */
  readonly aliases?: readonly string[] | undefined;
}
export interface Section {
  readonly name: AddSection;
  readonly load: Load<readonly Entry[]>;
}

const LINK: Entry = {
  id: "widget:link",
  title: "Link",
  detail: "Open a web address from Home",
  Icon: GlobeIcon,
  aliases: ["URL", "Website", "Bookmark"],
};

type Basic = "ask" | "recents" | "tips" | "bird" | "fresh";
function widgets(chat: boolean): Entry[] {
  const widget = (kind: Basic, detail: string, Icon?: LucideIcon): Entry => ({
    id: `widget:${kind}`,
    title: WIDGET_NAMES[kind],
    detail,
    item: { kind },
    ...(Icon ? { Icon } : {}),
  });
  return [
    ...(chat ? [widget("ask", "Ask a question with @ mentions", MessageCircleIcon)] : []),
    LINK,
    {
      id: "widget:note",
      title: WIDGET_NAMES.note,
      detail: "Leave yourself a reminder",
      item: { kind: "note", text: "" },
      Icon: StickyNoteIcon,
    },
    widget("recents", "Your latest apps and hubs", HistoryIcon),
    {
      id: "widget:folder",
      title: "Folder",
      detail: "Drop shortcuts inside",
      item: { kind: "folder", inside: [], name: "New folder" },
      Icon: FolderIcon,
    },
    widget("fresh", "How current your numbers are", ClockIcon),
    widget("bird", "See changes and waiting work"),
    widget("tips", "One thing to try at a time", LightbulbIcon),
  ];
}

/** Live numbers not on Home yet, then a shortcut to each metric's definition. */
function metricEntries(metrics: readonly Metric[], chosen: ReadonlySet<string>): Entry[] {
  return [
    ...metrics
      .filter((metric) => canBeOnHome(metric) && !chosen.has(metric.name))
      .map(({ name, title, aliases }): Entry => ({
        id: `number:${name}`,
        title,
        detail: "Live number",
        aliases,
        item: { kind: "number", metric: name },
        Icon: ChartLineIcon,
      })),
    ...metrics.map(({ name, title, aliases }): Entry => ({
      id: `metric:${name}`,
      title,
      detail: "Metric shortcut",
      aliases,
      item: { kind: "metric", target: name },
    })),
  ];
}

function entriesOf<T>(load: Load<T>, draw: (value: T) => Entry[]): Load<readonly Entry[]> {
  return load.state === "loaded" ? { state: "loaded", value: draw(load.value) } : load;
}

/** Everything Add offers, with the section the person asked for on top. */
export function useSections(first: AddSection | undefined): Section[] {
  const { api, apps, hubs, metrics, skills, chat, desktop } = useDesk();
  const charts = useLoad(api.listHomeWidgets);
  const shortcuts = (kind: "app" | "hub", detail: string) => (row: { id: string; title: string }) =>
    ({
      id: `${kind}:${row.id}`,
      title: row.title,
      detail,
      item: { kind, target: row.id },
    }) satisfies Entry;
  const chosen = new Set(
    desktop.layout.items.flatMap((item) => (item.kind === "number" ? [item.metric] : [])),
  );
  const sections: Section[] = [
    { name: "Widgets", load: { state: "loaded", value: widgets(chat !== undefined) } },
    {
      name: "Apps",
      load:
        apps.state === "loaded"
          ? entriesOf(hubs, (rows) => [
              ...apps.value.map(shortcuts("app", "App")),
              ...rows.map(shortcuts("hub", "Hub")),
            ])
          : apps,
    },
    { name: "Metrics", load: entriesOf(metrics, (rows) => metricEntries(rows, chosen)) },
    {
      name: "Charts",
      load: entriesOf(charts, (rows) =>
        rows.map(({ app, appTitle, kind, component, title }) => ({
          id: `chart:${app}:${component}`,
          title,
          detail: `${appTitle} · ${kind}`,
          Icon: ChartLineIcon,
          item: { kind: "component", app, component },
        })),
      ),
    },
  ];
  if (chat !== undefined) {
    sections.push({
      name: "Skills",
      load: entriesOf(skills, (rows) =>
        rows.map(({ name, description }) => ({
          id: `skill:${name}`,
          title: skillTitle(name),
          detail: description,
          item: { kind: "skill", target: name },
        })),
      ),
    });
  }
  return sections.toSorted((a, b) => Number(b.name === first) - Number(a.name === first));
}

/** An HTTPS address in full, or undefined for one Home won't save. */
export function safeAddress(text: string): string | undefined {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  return url?.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
}

export const isAddress = (text: string): boolean => /^https?:\/\//iu.test(text.trim());

/** What an address typed into the search box adds: a link to it, or the form when it isn't safe. */
function linkTo(address: string): Entry {
  const target = safeAddress(address);
  return target === undefined
    ? LINK
    : {
        ...LINK,
        title: `Link to ${new URL(target).hostname}`,
        detail: target,
        item: { kind: "link", target },
      };
}

/** The words in the line under a name count for less than any good match in a name. */
const DETAIL_SCORE = 0.25;
/** Letters scattered across a name score far under a real match, so beside one they are left out. */
const LEAST_OF_BEST = 0.2;
function scoreOf({ title, detail, aliases }: Entry, query: string): number {
  const inDetail = detail.toLowerCase().includes(query.toLowerCase());
  return Math.max(matchScore(title, query, aliases), inDetail ? DETAIL_SCORE : 0);
}

const bestOf = (scores: readonly { readonly score: number }[]): number =>
  Math.max(0, ...scores.map(({ score }) => score));

function matches(sections: readonly Section[], query: string): Section[] {
  const scored = sections.map(({ name, load }) => ({
    name,
    rows: entriesIn(load).map((entry) => ({ entry, score: scoreOf(entry, query) })),
  }));
  const least = bestOf(scored.flatMap(({ rows }) => rows)) * LEAST_OF_BEST;
  return scored
    .toSorted((a, b) => bestOf(b.rows) - bestOf(a.rows))
    .map(({ name, rows }) => {
      const kept = rows
        .filter(({ score }) => score > 0 && score >= least)
        .toSorted((a, b) => b.score - a.score);
      return { name, load: { state: "loaded", value: kept.map(({ entry }) => entry) } };
    });
}

const entriesIn = (load: Section["load"]): readonly Entry[] =>
  load.state === "loaded" ? load.value : [];
const hasRows = ({ load }: Section): boolean => load.state !== "loaded" || load.value.length > 0;

/** The sections with something to show. A search puts the best match first, so Enter adds it. */
export function narrowed(sections: readonly Section[], words: string): Section[] {
  const query = words.trim();
  if (query === "") {
    return sections.filter(hasRows);
  }
  if (isAddress(query)) {
    return [{ name: "Widgets", load: { state: "loaded", value: [linkTo(query)] } }];
  }
  const failed = sections.filter(({ load }) => load.state === "failed");
  return [...matches(sections, query).filter(hasRows), ...failed];
}
