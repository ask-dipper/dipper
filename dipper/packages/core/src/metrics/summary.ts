// What publishing a metric's or a segment's draft adds, in Dipper's own words, for whoever is asked to allow it
// (concept/commands.md, "The in-app agent asks before a write"). The words come from the draft,
// never from the AI model, so a description of the metric can't differ from the metric.
import { summaryOf } from "../drafts/versioned.ts";
import { listed } from "../listed.ts";
import { planMetric, planSegment } from "./plan.ts";
import { METRIC_DRAFTS, SEGMENT_DRAFTS } from "./stored.ts";

/** How each aggregation reads before the SQL it is taken of. */
const TAKES: Readonly<Record<string, string>> = {
  sum: "the sum of",
  count: "a count of rows with",
  count_distinct: "a count of distinct",
  avg: "the average of",
  min: "the lowest",
  max: "the highest",
};

/** What one kind of draft adds, said in a sentence. */
interface Said {
  /** Who would see it, and the terms it replaces. */
  readonly visibleTo: readonly string[];
  readonly retires: readonly { readonly title: string }[];
  readonly noun: "metric" | "segment" | "dimension";
  /** Whether the model already has it, so publishing changes it. */
  readonly changes: boolean;
  /** What uses the one it changes. */
  readonly uses: readonly string[];
  readonly title: string;
  readonly cube: string;
  readonly description: string;
  /** How it is worked out, such as "Calculated as a count of rows". */
  readonly how: string;
}

/** What a draft does, to which member, what uses it, and who would see it. */
export function subjectOf(said: Omit<Said, "retires" | "description" | "how">): string {
  const { visibleTo, noun, changes, uses, title, cube } = said;
  const does = changes ? `Changes the ${noun} "${title}" in` : `Adds the ${noun} "${title}" to`;
  const used =
    uses.length === 0 ? "" : `, which ${listed(uses)} ${uses.length === 1 ? "uses" : "use"}`;
  const who = visibleTo.includes("everyone") ? "everyone" : visibleTo.join(", ");
  return `${does} ${cube}${used}, for ${who}`;
}

function sentence(said: Said): string {
  const { retires, noun, description, how } = said;
  const terms = retires.map((term) => `"${term.title}"`).join(", ");
  const retiring = terms === "" ? "" : ` Removes the term ${terms}, which the ${noun} replaces.`;
  return `${subjectOf(said)} to query. ${description} ${how}.${retiring}`;
}

/** The metric the draft would add: its title, cube, description, calculation, and who would see it. */
export const metricDraftSummary = summaryOf(METRIC_DRAFTS, async ({ definition }, context) => {
  const { type, sql, filter } = definition;
  const taken = sql === undefined ? "a count of rows" : `${TAKES[type] ?? ""} ${sql}`.trim();
  const where = filter === undefined ? "" : `, where ${filter}`;
  return sentence({
    ...(await planMetric(context, definition)),
    ...definition,
    noun: "metric",
    how: `Calculated as ${taken}${where}`,
  });
});

/** The segment the draft would add, as metricDraftSummary says a metric. */
export const segmentDraftSummary = summaryOf(SEGMENT_DRAFTS, async ({ definition }, context) =>
  sentence({
    ...(await planSegment(context, definition)),
    ...definition,
    noun: "segment",
    how: `Keeps the rows where ${definition.sql}`,
  }),
);
