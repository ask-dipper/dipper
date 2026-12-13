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
  if (name.startsWith("dbt.snapshot.")) {
    return { label: "dbt snapshot", key: "snapshot" };
  }
  if (name.startsWith("dbt.seed.")) {
    return { label: "dbt seed", key: "seed" };
  }
  if (name.startsWith("cube.view.")) {
    return { label: "Cube view", key: "view" };
  }
  const group = commandGroup(name);
  return { label: group, key: group };
}
