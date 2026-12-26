import Type from "typebox";
import { hasRole, type Person } from "../access/access.ts";
import { visibleApps } from "../apps/files.ts";
import { defineCommand } from "../command.ts";
import { sectionTitles } from "../cubes/listed.ts";
import { organized, readSections } from "../cubes/organization.ts";
import { visibleMeta } from "../cube/request.ts";
import { calculationsOf } from "../cubes/calculation.ts";
import { metricsOf, withSharedTitles } from "../model/metric-list.ts";
import { MetricList, type Metric } from "../model/metric-result.ts";
import { readModel, type Located } from "../model/model.ts";
import { readModelReach } from "../model/view-reach.ts";
import { draftsMetrics } from "./roles.ts";

export const metricList = defineCommand({
  name: "metric.list",
  description:
    "Lists every metric the person's groups can query, in workspace section order, as the Metrics page shows them: each one's icon, title, description, aliases, whether higher or lower is better, its targets, the apps that read it, and the dimensions its cube offers to split it by. A metric that copies another names it in copyOf, and listed metrics that share a title name each other in sharesTitleWith. Unlisted supporting metrics are left out by default; set include_unlisted to include them. Pass include_calculation: true to include each metric's SQL calculation, filters, rolling window, and cube sources. It returns definitions only and runs no query. To find a metric from a question, use discover instead.",
  guidance:
    "Use to list every metric, or to read one's whole definition: its targets, the apps that read it, and the dimensions it splits by. Pass include_unlisted: true to include unlisted supporting metrics, and include_calculation: true to inspect the SQL, filters, and source tables behind metrics. To find a metric from the person's own words, use discover.",
  input: Type.Object(
    {
      include_unlisted: Type.Optional(
        Type.Boolean({
          description:
            "Include unlisted supporting metrics that are hidden by default from browsing and discovery.",
        }),
      ),
      include_calculation: Type.Optional(
        Type.Boolean({
          description:
            "Include each metric's calculation (aggregation, SQL, filters, rolling window) and declared cube sources.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: MetricList,
  effects: "read",
  mcp: "analyst",
  thread: true,
  role: "viewer",
  run: async ({ include_unlisted, include_calculation }, context) => {
    const [meta, apps, reach, saved, model] = await Promise.all([
      visibleMeta(context),
      visibleApps(context),
      readModelReach(context.repoDir),
      readSections(context.repoDir),
      include_calculation === true
        ? readModel(context.repoDir).catch((): Located[] => [])
        : Promise.resolve([]),
    ]);
    const { person } = context;
    const { cubes, sections } = organized(meta.cubes, saved);
    const headings = sectionTitles(sections);
    const listed = withSharedTitles(
      metricsOf(
        { ...meta, cubes },
        apps.filter((app) => app.archived === undefined),
        reach,
      ),
    ).map((metric) =>
      sections.length
        ? { ...metric, section: headings.get(metric.name.split(".")[0] ?? "") ?? "Other" }
        : metric,
    );
    const enriched =
      include_calculation === true ? withCalculations(listed, meta.cubes, model) : listed;
    return {
      result: {
        // An archived app is hidden everywhere but the Apps page's Archived list.
        metrics:
          include_unlisted === true
            ? enriched
            : enriched.filter((metric) => metric.unlisted !== true),
        can: {
          editWording: mayEditWording(person),
          openCalculation: hasRole(person, "developer"),
          addMetric: mayEditWording(person),
          draftMetric: draftsMetrics(person),
        },
      },
    };
  },
});

function sourcesOfCube(meta: Readonly<Record<string, unknown>> | undefined): string[] | undefined {
  const sources = meta?.["sources"];
  if (!Array.isArray(sources) || !sources.every((item) => typeof item === "string")) {
    return undefined;
  }
  return sources.length === 0 ? undefined : sources;
}

function withCalculations(
  metrics: readonly Metric[],
  cubes: readonly { readonly name: string; readonly meta?: Readonly<Record<string, unknown>> }[],
  model: readonly Located[],
): Metric[] {
  const calculations = calculationsOf(model.map((located) => located.cube));
  const sourcesByCube = new Map(cubes.map((cube) => [cube.name, sourcesOfCube(cube.meta)]));
  return metrics.map((metric) => {
    const calculation = calculations.get(metric.name);
    const sources = sourcesByCube.get(metric.name.split(".", 1)[0] ?? metric.name);
    return {
      ...metric,
      ...(calculation === undefined ? {} : { calculation }),
      ...(sources === undefined ? {} : { sources }),
    };
  });
}

/**
 * Whether the person may edit a metric's wording (its title, description, aliases, and icon):
 * developers and Dipper's support account (concept/metrics.md#who-changes-what).
 */
function mayEditWording(person: Person): boolean {
  return hasRole(person, "developer") || person.support;
}
