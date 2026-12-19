import Type from "typebox";
import { hasRole, type Person } from "../access/access.ts";
import { visibleApps } from "../apps/files.ts";
import { defineCommand } from "../command.ts";
import { sectionTitles } from "../cubes/listed.ts";
import { organized, readSections } from "../cubes/organization.ts";
import { visibleMeta } from "../cube/request.ts";
import { metricsOf, withSharedTitles } from "../metrics/list.ts";
import { MetricList } from "../metrics/result.ts";
import { readModelReach } from "../model/view-reach.ts";

export const metricList = defineCommand({
  name: "metric.list",
  description:
    "Lists every metric the person's groups can query, in workspace section order, as the Metrics page shows them: each one's icon, title, description, aliases, whether higher or lower is better, its targets, the apps that read it, and the dimensions its cube offers to split it by. A metric that copies another names it in copyOf, and listed metrics that share a title name each other in sharesTitleWith. Unlisted supporting metrics are left out by default; set include_unlisted to include them. It returns definitions only and runs no query. To find a metric from a question, use discover instead.",
  guidance:
    "Use to list every metric, or to read one's whole definition: its targets, the apps that read it, and the dimensions it splits by. Pass include_unlisted: true to include unlisted supporting metrics. To find a metric from the person's own words, use discover.",
  input: Type.Object(
    {
      include_unlisted: Type.Optional(
        Type.Boolean({
          description:
            "Include unlisted supporting metrics that are hidden by default from browsing and discovery.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: MetricList,
  effects: "read",
  role: "viewer",
  run: async ({ include_unlisted }, context) => {
    const [meta, apps, reach, saved] = await Promise.all([
      visibleMeta(context),
      visibleApps(context),
      readModelReach(context.repoDir),
      readSections(context.repoDir),
    ]);
    const { person } = context;
    const { cubes, sections } = organized(meta.cubes, saved);
    const headings = sectionTitles(sections);
    const all = withSharedTitles(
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
    return {
      result: {
        // An archived app is hidden everywhere but the Apps page's Archived list.
        metrics: include_unlisted === true ? all : all.filter((metric) => metric.unlisted !== true),
        can: {
          editWording: mayEditWording(person),
          openCalculation: hasRole(person, "developer"),
          addMetric: mayEditWording(person),
        },
      },
    };
  },
});

/**
 * Whether the person may edit a metric's wording (its title, description, aliases, and icon):
 * developers and Dipper's support account (concept/metrics.md#who-changes-what).
 */
function mayEditWording(person: Person): boolean {
  return hasRole(person, "developer") || person.support;
}
