// An earlier version of a metric as the draft that would put it back (concept/metrics.md#adding-a-metric).
// A draft holds a metric's own definition and nothing else, so who sees the metric stays as it is
// now, and so does whatever else a person wrote on it by hand that isn't its calculation.
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { listed } from "../listed.ts";
import type { ModelMember } from "../model/model.ts";
import { describeErrors } from "../schema/describe.ts";
import { MetricDraft } from "./draft.ts";
import { differing, differingMeta } from "./history.ts";

/** The keys a draft writes on the metric, and on its meta (model/member-edit.ts). */
const DRAFTED = new Set(["name", "title", "description", "sql", "type", "format", "filters"]);
const DRAFTED_META = new Set(["icon", "aliases", "better", "agent_note", "unlisted", "copy_of"]);
/** What decides who can query the metric, which a restore never changes. */
const KEPT = new Set(["public", "shown"]);

/** A draft that says what the earlier version did, and what the person should know of it. */
interface Restored {
  readonly definition: MetricDraft;
  readonly notes: string[];
}

/** A definition's fields, as a draft names them. One the metric doesn't have is left out. */
function fieldsFrom(member: ModelMember): Map<string, unknown> {
  const own = fieldsOf(member);
  const meta = fieldsOf(member.meta);
  const filters = (member.filters ?? []).map(({ sql }) => sql);
  const fields: (readonly [string, unknown])[] = [
    ...["title", "description", "type", "sql"].map((key) => [key, own.get(key)] as const),
    // Cube counts a row that meets every filter.
    ["filter", filters.length > 1 ? filters.map((sql) => `(${sql})`).join(" AND ") : filters[0]],
    // A metric with no format is a plain number.
    ["format", own.get("format") ?? "number"],
    ...["better", "aliases", "agent_note", "icon", "copy_of"].map(
      (key) => [key, meta.get(key)] as const,
    ),
    ["unlisted", meta.get("unlisted") === true ? true : undefined],
  ];
  return new Map(fields.filter(([, value]) => value !== undefined));
}

/** The words every draft needs, which a metric written by hand may never have had. */
const NEEDED = new Map([
  ["title", "title"],
  ["description", "description"],
  ["better", "word on whether higher or lower is better"],
]);

/**
 * The draft that puts the metric's earlier definition back, under the name it has now. Throws when
 * the version holds something a draft can't, which would restore another number than it showed.
 */
export function restoredDraft(
  { cube, member: now }: { readonly cube: string; readonly member: ModelMember },
  old: ModelMember,
): Restored {
  const own = differing(old, now).filter((key) => key !== "meta" && !DRAFTED.has(key));
  const beyond = own.filter((key) => !KEPT.has(key));
  if (beyond.length > 0) {
    throw new CommandError(
      "invalid_input",
      `That version differs from the metric now in ${listed(beyond)}, which a metric's draft can't change. Change the metric with cube.edit, which changes the file itself.`,
    );
  }
  const [fields, today] = [fieldsFrom(old), fieldsFrom(now)];
  const filled = [...NEEDED].filter(([key]) => !fields.has(key) && today.has(key));
  const definition = {
    cube,
    name: now.name,
    ...Object.fromEntries(fields),
    ...Object.fromEntries(filled.map(([key]) => [key, today.get(key)])),
  };
  if (!Value.Check(MetricDraft, definition)) {
    throw new CommandError(
      "invalid_input",
      `That version holds something a metric's draft can't: ${describeErrors(MetricDraft, definition)}. Change the metric with cube.edit, which changes the file itself.`,
    );
  }
  const kept = [
    ...own.filter((key) => KEPT.has(key)),
    ...differingMeta(old, now).filter((key) => !DRAFTED_META.has(key)),
  ];
  return {
    definition,
    notes: [
      ...filled.map(([, words]) => `That version had no ${words}, so the draft keeps today's.`),
      ...(old.name === now.name
        ? []
        : [`The metric keeps the name it has now, ${cube}.${now.name}.`]),
      ...(kept.length === 0 ? [] : [`These stay as they are now: ${listed(kept)}.`]),
    ],
  };
}
