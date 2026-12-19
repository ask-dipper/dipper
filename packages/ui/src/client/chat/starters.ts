// The starters of an empty chat (concept/chat.md#starters): a few questions to press, chosen by
// the page and the person's role, each showing one thing the chat can do. Where it can, a starter
// names something of the person's own: an app to open, the open app, one of its components, a
// metric, or a skill to run.
import type { Metric } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import { runSkill } from "./skills.ts";

/** The app open on the page, as far as the starters name it. */
export interface OpenForStarters {
  readonly title: string;
  /** The titles of its components that have one. */
  readonly components: readonly string[];
  /** Set when the app has a date input, with the value it holds now. */
  readonly dates?: { readonly value: unknown } | undefined;
}

export interface Where {
  /** The app open on the page. None on any other page. */
  readonly open?: OpenForStarters | undefined;
  /** The titles of apps the person could open: their pinned and recent ones, or else any. */
  readonly apps: readonly string[];
  /** The titles of metrics worth asking for: the ones the person's apps read, or else any. */
  readonly metrics: readonly string[];
  /** The names of the skills the person can run. */
  readonly skills: readonly string[];
  /** Whether the person may edit apps. */
  readonly editor: boolean;
  /** Whether the page shows dark mode now. */
  readonly dark: boolean;
  /** A number from 0 up to 1, which picks among the names. The same roll picks the same ones. */
  readonly roll: number;
}

type Asked = Pick<Metric, "title" | "targetFor" | "apps">;

/** The titles of metrics a starter may ask for: the ones an app reads, or else any but targets. */
export function metricsToAsk(metrics: readonly Asked[]): readonly string[] {
  const own = metrics.filter(({ targetFor }) => targetFor === undefined);
  const read = own.filter(({ apps }) => apps.length > 0);
  return (read.length > 0 ? read : own).map(({ title }) => title);
}

const UNUSUAL = "Anything unusual this week?";

/** One of the list, by the roll. A different salt picks apart from the other slots. */
function pick<T>(list: readonly T[], roll: number, salt: number): T | undefined {
  return list[Math.floor(((roll * salt) % 1) * list.length)];
}

/** What a date input's value says of its period, as far as the periods below go. */
const Period = Type.Object({
  operator: Type.String(),
  unit: Type.Optional(Type.String()),
  count: Type.Optional(Type.Number()),
});

/** The periods a starter offers, each with the value that already shows it. */
const PERIODS = [
  { words: "last quarter", operator: "in_last", unit: "quarter", count: 1 },
  { words: "last month", operator: "in_last", unit: "month", count: 1 },
  { words: "the last 90 days", operator: "in_last", unit: "day", count: 90 },
  { words: "this year", operator: "in_current", unit: "year", count: undefined },
];

/** The periods other than the one the date input holds now. */
function otherPeriods(value: unknown): readonly string[] {
  const now = Value.Check(Period, value) ? value : undefined;
  return PERIODS.filter(
    ({ operator, unit, count }) =>
      now?.operator !== operator || now.unit !== unit || now.count !== count,
  ).map(({ words }) => words);
}

/** The starters that fit the open app, the ones to keep first. */
function appStarters(open: OpenForStarters, where: Where): readonly string[] {
  const { editor, roll } = where;
  const period =
    open.dates === undefined ? undefined : pick(otherPeriods(open.dates.value), roll, 3);
  const component = pick(open.components, roll, 7);
  return [
    `Tell me how ${open.title} is going`,
    ...(period === undefined ? [] : [`Show me ${period}`]),
    ...(editor ? ["I'd like to make a change to this app"] : []),
    ...(component === undefined ? [] : [`Explain "${component}"`]),
    ...skillStarter(where),
    UNUSUAL,
  ];
}

/** The message that runs one of the person's skills, as typing / and picking it sends. */
function skillStarter({ skills, roll }: Where): readonly string[] {
  const skill = pick(skills, roll, 11);
  return skill === undefined ? [] : [runSkill(skill)];
}

function homeStarters(where: Where): readonly string[] {
  const { apps, metrics, roll } = where;
  const app = pick(apps, roll, 1);
  const metric = pick(metrics, roll, 5);
  const welcome = "Help me get started with Dipper";
  const data = "What data can I ask about?";
  const extra =
    app !== undefined && metric !== undefined
      ? pick([welcome, ...skillStarter(where), data, UNUSUAL], roll, 3)
      : skillStarter(where)[0];
  return [
    app === undefined ? welcome : `Open ${app} and tell me how things are going`,
    metric === undefined ? data : `What was ${metric} last week?`,
    extra ?? UNUSUAL,
  ];
}

/** Three starters for the page, then the one that switches light and dark mode. */
export function startersFor(where: Where): readonly string[] {
  const { open, dark } = where;
  const first = open === undefined ? homeStarters(where) : appStarters(open, where);
  return [...first.slice(0, 3), dark ? "Switch to light mode" : "Switch to dark mode"];
}
