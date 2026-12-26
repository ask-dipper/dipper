// What publishing a cube's draft adds, in Dipper's own words, for whoever is asked to allow it
// (concept/commands.md, "The in-app agent asks before a write"). The words come from the draft,
// never from the AI model, so a description of the cube can't differ from the cube.
import { summaryOf } from "../drafts/versioned.ts";
import { planAudience } from "./audience.ts";
import { planCubeEdit } from "./edit-plan.ts";
import { planCube } from "./plan.ts";
import { planReview } from "./review.ts";
import {
  AUDIENCE_DRAFTS,
  CUBE_DRAFTS,
  CUBE_EDIT_DRAFTS,
  REVIEW_DRAFTS,
  VIEW_DRAFTS,
  VIEW_EDIT_DRAFTS,
} from "./stored.ts";
import { planViewEdit } from "./view-edit-plan.ts";
import { planView } from "./view-plan.ts";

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
  const keyed = key.tested ? {} : { details: `Cube counts its key, ${key.column}, first.` };
  const source =
    definition.warehouse === undefined
      ? `the dbt mart ${mart}`
      : `the warehouse table or view ${definition.table ?? mart}`;
  return {
    summary: `Adds the cube "${title}" on ${source}, for ${who} to query, with ${counted(metrics.length, "metric")} and ${counted(dimensions, "dimension")}. ${description}${fewer}`,
    ...keyed,
  };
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

/**
 * What publishing a review records: which columns are personal data and which aren't, the columns
 * called unique, and the review's own warnings.
 */
export const reviewDraftSummary = summaryOf(REVIEW_DRAFTS, async (kept, context) => {
  const { columns, warnings } = await planReview(context, kept.definition);
  const named = (each: typeof columns): string => each.map(({ name }) => name).join(", ");
  const said = [
    [columns.filter(({ pii }) => pii), "Personal data"] as const,
    [columns.filter(({ pii }) => !pii), "Not personal data"] as const,
    [columns.filter(({ unique }) => unique === true), "Unique on every row"] as const,
  ].flatMap(([each, label]) => (each.length === 0 ? [] : [` ${label}: ${named(each)}.`]));
  const related = columns.flatMap(({ name, relates_to: to }) =>
    to === undefined ? [] : [` ${name} points at ${to.cube}.${to.column}.`],
  );
  const told = warnings.map((warning) => ` ${warning}`);
  return `Records what is known of the columns of ${kept.name}.${[...said, ...related, ...told].join("")}`;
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
  return {
    summary: `${changes ? "Changes" : "Adds"} the Cube view "${title}" for ${groups.join(", ")}, with ${counted(fields.length, "field")}.${used}`,
    details: `Fields: ${fields.join(", ")}.${shared}${calculation}`,
  };
});

/** What publishing a cube's file draft changes, who sees less, and what uses what it changes. */
export const cubeEditSummary = summaryOf(CUBE_EDIT_DRAFTS, async (kept, context) => {
  const { changes, uses, warnings } = await planCubeEdit(context, kept.definition);
  return `Edits the cube ${kept.name}. ${[...changes, ...uses, ...warnings].join(" ")}`;
});

/** What publishing a view's file draft changes, who sees more or less, and what uses the view. */
export const viewEditSummary = summaryOf(VIEW_EDIT_DRAFTS, async (kept, context) => {
  const { changes, uses, warnings } = await planViewEdit(context, kept.definition);
  return `Edits the Cube view ${kept.name}. ${[...changes, ...uses, ...warnings].join(" ")}`;
});
