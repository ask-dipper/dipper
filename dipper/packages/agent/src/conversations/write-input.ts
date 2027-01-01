// A permission question and the preview it describes must refer to the same command target.
import { commandGroup, fieldsOf } from "@dipper/core";

/**
 * Whether a draft.* call is about a client's own pipe, which the loads commands teach and ask about
 * in their own words, rather than about the model.
 */
export const isPipeDraft = (command: string, input: unknown): boolean =>
  command.startsWith("draft.") && fieldsOf(input).get("kind") === "source.pipe";

/** Parts of a group whose commands name something of their own. */
const PARTS = [
  { of: "dbt.project.", label: "dbt project file", key: "file" },
  { of: "dbt.", label: "dbt model", key: "model" },
  { of: "cube.view.", label: "Cube view", key: "view" },
] as const;

const KIND_LABELS = new Map<unknown, string>([
  ["app", "app"],
  ["dbt", "dbt model"],
  ["dbt.snapshot", "dbt snapshot"],
  ["dbt.seed", "dbt seed"],
]);

/** Commands that take a kind of thing and its name. */
const KINDED = [
  { of: /^(?:draft|version)\./, label: "draft" },
  { of: /^model\.rename$/, label: "model" },
  { of: /^dbt\.(?:draft|edit|remove)$/, label: "dbt model" },
] as const;

/**
 * The thing a write changes and the input key that names it. A pin names an app or a hub by its own
 * key, which the input gives.
 */
export function writeTarget(
  name: string,
  input?: unknown,
): { readonly label: string; readonly key: string } {
  if (name === "routine.create") {
    return { label: "routine", key: "name" };
  }
  if (name.startsWith("routine.")) {
    return { label: "routine", key: "id" };
  }
  if (name.startsWith("pin.")) {
    const noun = fieldsOf(input).has("hub") ? "hub" : "app";
    return { label: noun, key: noun };
  }
  const kinded = KINDED.find(({ of }) => of.test(name));
  if (kinded !== undefined) {
    return { label: KIND_LABELS.get(fieldsOf(input).get("kind")) ?? kinded.label, key: "name" };
  }
  const group = commandGroup(name);
  const fields = fieldsOf(input);
  // An event or a hub being saved goes by its title, and a skill by its ID.
  const key = [group, "title", "id"].find((each) => typeof fields.get(each) === "string");
  return PARTS.find(({ of }) => name.startsWith(of)) ?? { label: group, key: key ?? group };
}
