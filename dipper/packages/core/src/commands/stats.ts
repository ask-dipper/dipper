import { defineCommand } from "../command.ts";
import { comparisonQueries } from "../stats/comparisons.ts";
import { bounded, runStatistics } from "../stats/run.ts";
import {
  AnalysisResult,
  ClusterInput,
  CompareInput,
  CorrelateInput,
  DriversInput,
  SeriesInput,
} from "../stats/schema.ts";

const common = { output: AnalysisResult, effects: "read", mcp: "analyst", role: "viewer" } as const;
export const statisticsCommands = [
  defineCommand({
    ...common,
    name: "stats.correlate",
    description:
      "Tests a detrended Spearman relationship, with an optional lag. A relationship does not show a cause. Report how many pairs were tried in the conversation.",
    input: CorrelateInput,
    run: async (input, context) =>
      runStatistics({ ...input, method: "correlate" }, bounded(context)),
  }),
  defineCommand({
    ...common,
    name: "stats.trend",
    description:
      "Tests growth with Mann-Kendall and Sen's slope, seasonal when a weekly or yearly pattern is present. Needs at least eight complete periods, or three seasons.",
    input: SeriesInput,
    run: async (input, context) => runStatistics({ ...input, method: "trend" }, bounded(context)),
  }),
  defineCommand({
    ...common,
    name: "stats.anomaly",
    description:
      "Finds unusual periods after removing the trend and any weekly or yearly pattern, with expected ranges and overlapping visible events.",
    input: SeriesInput,
    run: async (input, context) => runStatistics({ ...input, method: "anomaly" }, bounded(context)),
  }),
  defineCommand({
    ...common,
    name: "stats.compare",
    description:
      "Compares means with a bootstrap interval and Mann-Whitney row test, using baseline queries, app calendar comparisons, or two events.",
    input: CompareInput,
    run: async (input, context) => {
      const scoped = bounded(context);
      const [query, baseline] = await comparisonQueries(input, scoped);
      const { value, includeIncomplete = false } = input;
      return runStatistics(
        { method: "compare", query, baseline, value, includeIncomplete },
        scoped,
      );
    },
  }),
  defineCommand({
    ...common,
    name: "stats.cluster",
    description:
      "Finds 2–8 customer groups by standardized k-means and silhouette score. Pages up to 200,000 hashed customer keys; returns summaries only. Groups under 30 are too small to describe.",
    input: ClusterInput,
    run: async (input, context) => runStatistics({ ...input, method: "cluster" }, bounded(context)),
  }),
  defineCommand({
    ...common,
    name: "stats.drivers",
    description:
      "Ranks trait effect sizes between a customer group and everyone else, correcting multiple p-values. A relationship does not show a cause. Report all comparisons tried. Both groups need 30 customers.",
    input: DriversInput,
    run: async (input, context) => runStatistics({ ...input, method: "drivers" }, bounded(context)),
  }),
];
