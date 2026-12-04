// What app.set's question says it does: the setting's own verb when the call changes one, such as
// "Archive Weekly sales?", and "Change the settings of" when it changes several.
import { fieldsOf } from "./approval.ts";

const SEVERAL = "Change the settings of";

/** The setting each input key changes, where a setting takes two keys. */
const SETTING: Readonly<Record<string, string>> = { color: "icon", groups: "visibility" };

const VERBS: Readonly<Record<string, string>> = {
  title: "Rename",
  icon: "Change the icon of",
  visibility: "Change who can see",
  owner: "Change the owner of",
};

/** The verb app.set's input asks with, and whether it already says the flag it sets. */
export function settingVerb(input: unknown): { readonly verb: string; readonly says: boolean } {
  const fields = fieldsOf(input);
  const settings = new Set(
    [...fields.keys()].filter((key) => key !== "app").map((key) => SETTING[key] ?? key),
  );
  const [setting] = settings;
  if (settings.size !== 1 || setting === undefined) {
    return { verb: SEVERAL, says: false };
  }
  if (setting === "archived") {
    return { verb: fields.get(setting) === false ? "Restore" : "Archive", says: true };
  }
  if (setting === "locked") {
    return { verb: fields.get(setting) === false ? "Unlock" : "Lock", says: true };
  }
  return { verb: VERBS[setting] ?? SEVERAL, says: false };
}
