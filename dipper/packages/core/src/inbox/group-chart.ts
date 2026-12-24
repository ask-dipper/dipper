import Type, { type Static } from "typebox";
import type { Person } from "../access/access.ts";
import type { Commands, Context } from "../command.ts";
import { Member } from "../cube/schema.ts";
import { addDays, addUnits, startOf, todayIn } from "../dates/calendar.ts";
import { Day } from "../loads/history.ts";
import { strict } from "../strict.ts";
import { chartQuery, checkAttachment } from "./attachments.ts";
import type { InboxMessage } from "./schema.ts";
import { catalog, dataReply, stamp } from "./shared-data.ts";

export const ChartPlan = Type.Object(
  {
    kind: Type.Literal("chart"),
    measure: Member,
    from: Day,
    to: Day,
    granularity: Type.Enum(["day", "week", "month"]),
  },
  strict,
);
type ChartPlan = Static<typeof ChartPlan>;

function chartWords(subject: string) {
  const grouping = / by (day|week|month)\b/u;
  const grain = grouping.exec(subject)?.[1];
  const granularity = grain === "week" || grain === "month" ? grain : "day";
  const range = / (?:for )?(?:the )?(?:last|past) (?:(\d{1,3}) days?|(week|month))$/u;
  const metric = subject.replace(grouping, "");
  const match = range.exec(metric);
  const measure = metric.replace(range, "");
  const days = Number(match?.[1] ?? 30);
  const period = match?.[2];
  return { measure, days, period, granularity } as const;
}

/** Without chat a short, explicit chart command still works. No guesses about a
 * partial metric name or extra filters. Dates use the workspace calendar. */
export function directChart(context: Context, text: string): ChartPlan | undefined {
  const words = text
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/[?.!]+$/gu, "");
  const prefix =
    /^@dipper,? (?:please )?(?:chart|plot|graph|(?:show|draw|make)(?: me)? (?:a )?(?:chart|graph) of) /u;
  if (!prefix.test(words)) {
    return undefined;
  }
  const subject = words.replace(prefix, "");
  const { measure, days, period, granularity } = chartWords(subject);
  const today = todayIn(context.timezone, context.now());
  if (period === "week" || period === "month") {
    const start = startOf(today, period, context.weekStart);
    return {
      kind: "chart",
      measure,
      from: addUnits(start, -1, period),
      to: addDays(start, -1),
      granularity,
    };
  }
  if (days < 1 || days > 366) {
    return undefined;
  }
  return { kind: "chart", measure, from: addDays(today, 1 - days), to: today, granularity };
}

export async function groupChart(
  context: Context,
  commands: Commands,
  people: Person[],
  plan: ChartPlan,
  byTitle = false,
): Promise<Pick<InboxMessage, "text" | "attachments" | "query" | "proof"> | undefined> {
  const { charts } = await catalog(context, people);
  const term = plan.measure.toLowerCase();
  const matches = [...charts.values()].filter(
    (m) =>
      m.name === plan.measure ||
      (byTitle && [m.title, ...m.aliases].some((word) => word.toLowerCase() === term)),
  );
  const metric = matches[0];
  if (matches.length !== 1 || !metric) {
    return {
      text: "Which metric should I chart? Use an exact name everyone here can see, or type @ to choose a chart.",
    };
  }
  const chart = { ...plan, measure: metric.name, date: metric.date, title: metric.title };
  checkAttachment(chart);
  const query = chartQuery(chart, context.weekStart);
  const title = await dataReply(context, commands, people, query, true);
  return title === undefined
    ? undefined
    : { text: title, attachments: [{ ...chart, title }], query, proof: stamp(people) };
}
