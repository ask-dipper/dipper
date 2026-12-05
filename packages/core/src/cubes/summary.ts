// What publishing a cube's draft adds, in Dipper's own words, for whoever is asked to allow it
// (concept/commands.md, "The in-app agent asks before a write"). The words come from the draft,
// never from the AI model, so a description of the cube can't differ from the cube.
import { summaryOf } from "../drafts/versioned.ts";
import { planAudience } from "./audience.ts";
import { planCube } from "./plan.ts";
import { AUDIENCE_DRAFTS, CUBE_DRAFTS, CUBE_YAML_DRAFTS, VIEW_DRAFTS } from "./stored.ts";
import { planView } from "./view-plan.ts";
import { planCubeYaml } from "./yaml-plan.ts";
import type { CubeYamlMemberDiff } from "./yaml-preview-result.ts";

const counted = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? "" : "s"}`;

/**
 * The cube the draft would add: its title, mart, description, how many metrics and dimensions it
 * has, and the groups that would see it.
 */
export const cubeDraftSummary = summaryOf(CUBE_DRAFTS, async ({ definition }, context) => {
  const { title, mart, description, groups, metrics } = definition;
  const { members, key } = await planCube(context, definition);
  const dimensions = members.filter(({ kind }) => kind === "dimension").length;
  const who = groups.includes("everyone") ? "everyone" : groups.join(", ");
  const everyone = (seen: readonly string[]): boolean =>
    seen.includes("everyone") || groups.every((group) => seen.includes(group));
  const narrowed = members.filter(({ visibleTo }) => !everyone(visibleTo)).map(({ name }) => name);
  const fewer =
    narrowed.length === 0
      ? ""
      : ` ${narrowed.join(", ")} ${narrowed.length === 1 ? "is" : "are"} for fewer groups.`;
  const keyed = key.tested ? "" : ` Cube counts its key, ${key.column}, first.`;
  return `Adds the cube "${title}" on the dbt mart ${mart}, for ${who} to query, with ${counted(metrics.length, "metric")} and ${counted(dimensions, "dimension")}. ${description}${fewer}${keyed}`;
});

/**
 * What publishing the draft of who sees a cube changes: the groups that see it after, and who
 * gains it, who loses it, and what uses it, in the draft's own warnings.
 */
export const audienceDraftSummary = summaryOf(AUDIENCE_DRAFTS, async (kept, context) => {
  const { groups, warnings } = await planAudience(context, kept.definition);
  const told = warnings.map((warning) => ` ${warning}`).join("");
  return `Shows the cube ${kept.name} to ${groups.join(", ")}, and to no other group.${told}`;
});

/** What publishing a view's draft adds or changes: its fields, its groups, and what uses it. */
export const viewDraftSummary = summaryOf(VIEW_DRAFTS, async ({ definition }, context) => {
  const {
    title,
    groups,
    paths,
    uses,
    changes,
    multi_fact: multiFact,
  } = await planView(context, definition);
  const fields = paths.flatMap(({ path, fields: selected }) =>
    selected.map(({ name: field, alias }) =>
      alias === undefined ? `${path}.${field}` : `${path}.${field} as ${alias}`,
    ),
  );
  const used = uses.length > 0 ? ` Used by ${uses.join(", ")}.` : "";
  const calculation = (multiFact?.measures ?? [])
    .map(({ name, sql }) => ` ${name}: ${sql}.`)
    .join("");
  const pathsOf = (each: readonly { path: string }[]) => each.map(({ path }) => path).join(", ");
  const shared =
    multiFact === undefined
      ? ""
      : ` Facts: ${pathsOf(paths.slice(0, multiFact.facts ?? 2))}. Shared dimensions: ${pathsOf(paths.slice(multiFact.facts ?? 2))}.`;
  return `${changes ? "Changes" : "Adds"} the Cube view "${title}" for ${groups.join(", ")}: ${fields.join(", ")}.${shared}${calculation}${used}`;
});

function memberSummaryParts(diff: CubeYamlMemberDiff, one: string): string[] {
  return [
    ...(diff.added.length === 0 ? [] : [`adds ${counted(diff.added.length, one)}`]),
    ...(diff.changed.length === 0 ? [] : [`changes ${counted(diff.changed.length, one)}`]),
    ...(diff.removed.length === 0 ? [] : [`removes ${counted(diff.removed.length, one)}`]),
    ...(diff.reordered ? [`reorders ${one}s`] : []),
  ];
}

function summaryEditsText(plan: Awaited<ReturnType<typeof planCubeYaml>>): string {
  const { summary } = plan;
  const cubeUpdates = plan.changes ? summary.cubeFields : [];
  const edits = [
    ...memberSummaryParts(summary.measures, "metric"),
    ...memberSummaryParts(summary.dimensions, "dimension"),
    ...memberSummaryParts(summary.segments, "segment"),
    ...memberSummaryParts(summary.joins, "join"),
    ...(cubeUpdates.length > 0 ? [`updates ${cubeUpdates.join(", ")}`] : []),
  ];
  return edits.length > 0 ? `: ${edits.join(", ")}` : "";
}

function formatYamlPlanSummary(plan: Awaited<ReturnType<typeof planCubeYaml>>): string {
  const { summary, audience, retires, uses } = plan;
  const head = `${plan.changes ? "Updates" : "Adds"} cube "${plan.title}" (${plan.file})`;
  const candidates: readonly (readonly [string, readonly string[]])[] = [
    ["Shows to", audience.gains],
    ["Hides from", audience.loses],
    ["Unflags PII on", summary.unflaggedPii],
    ["Retires", retires.map((t) => t.title)],
    ["Used by", uses],
  ];
  const sentences = candidates
    .filter(([, items]) => items.length > 0)
    .map(([prefix, items]) => `${prefix} ${items.join(", ")}.`);
  const suffix = sentences.length > 0 ? ` ${sentences.join(" ")}` : "";
  return `${head}${summaryEditsText(plan)}.${suffix}`;
}

/**
 * Offline summary of what publishing a cube.yaml draft does: new cube or semantic edits, audience
 * shifts, PII unflagging, retired terms, drift, and workspace uses.
 */
export const cubeYamlDraftSummary = summaryOf(CUBE_YAML_DRAFTS, async ({ definition }, context) => {
  const plan = await planCubeYaml(context, definition, { strictDrift: false });
  return plan.drifted ? undefined : formatYamlPlanSummary(plan);
});
