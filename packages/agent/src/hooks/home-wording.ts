// What the agent asks before it changes the person's own Home with home.set: the metrics it shows,
// the days its tiles cover, or the default it puts back (concept/interface.md#home).
import { DEFAULT_HOME_DAYS, listed } from "@dipper/core";
import { fieldsOf, type Worded } from "./approval.ts";

/** What the metrics become, or nothing when the input leaves them as they are. */
function metricsWords(metrics: unknown): string | undefined {
  if (metrics === null) {
    return "Shows the workspace's metrics again.";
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
export const homeWording: Worded = (input) => {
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
