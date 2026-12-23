// A permission question and the preview it describes must refer to the same command target.
import { commandGroup } from "@dipper/core";

/** The fields of a call's input, which the AI model wrote. None when it isn't an object. */
export const fieldsOf = (input: unknown): ReadonlyMap<string, unknown> =>
  new Map(typeof input === "object" && input !== null ? Object.entries(input) : []);

/**
 * Whether a draft.* call is about a client's own pipe, which the loads commands teach and ask about
 * in their own words, rather than about the model.
 */
export const isPipeDraft = (command: string, input: unknown): boolean =>
  command.startsWith("draft.") && fieldsOf(input).get("kind") === "source.pipe";

/** Parts of a group whose commands name something of their own. */
const PARTS = [
  { of: "dbt.snapshot.", label: "dbt snapshot", key: "snapshot" },
  { of: "dbt.project.", label: "dbt project file", key: "file" },
  { of: "dbt.seed.", label: "dbt seed", key: "seed" },
  { of: "cube.view.", label: "Cube view", key: "view" },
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
  if (name.startsWith("draft.")) {
    return { label: "draft", key: "name" };
  }
  if (name === "model.rename") {
    return { label: "model", key: "name" };
  }
  const group = commandGroup(name);
  return PARTS.find(({ of }) => name.startsWith(of)) ?? { label: group, key: group };
}
