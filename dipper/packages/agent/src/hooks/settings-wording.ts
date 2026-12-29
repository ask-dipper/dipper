// What the agent asks before it changes a setting of the workspace, its chart palette, a source
// that is on, or the dbt project's own files, in Dipper's own words: which settings, and their new values (concept/settings.md).
import { fieldsOf, givesOnlySchedule, listed, nameInWords } from "@dipper/core";
import { briefly, type Worded, type Wording } from "./approval.ts";

/** Each setting the call names, and its new value on a line, as far as a glance takes in. */
function valuesOf(input: unknown): { names: string[]; lines: string } {
  const settings = [...fieldsOf(fieldsOf(input).get("settings"))];
  return {
    names: settings.map(([name]) => name),
    lines: briefly(
      settings.map(([name, value]) =>
        value === null
          ? `${name}: taken out`
          : `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
      ),
    ).join("\n"),
  };
}

function workspaceWording(input: unknown): Wording {
  const { names, lines } = valuesOf(input);
  return {
    question: `Change ${listed(names)} for the whole workspace?`,
    effect: `${lines}\n\nIt changes for everyone.`,
    details: "Dipper checks the whole settings file, then saves the change as you.",
  };
}

function paletteWording(input: unknown): Wording {
  const palette = fieldsOf(input).get("palette");
  return {
    question: "Change the colors of every chart in the workspace?",
    effect: Array.isArray(palette)
      ? `New colors, in order: ${palette.join(", ")}.`
      : `New palette: ${String(palette)}.`,
  };
}

function sourceWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const { names, lines } = valuesOf(input);
  const place = [fields.get("source"), fields.get("connection")].filter(Boolean).join(".");
  const table = fields.get("table");
  if (table === undefined && givesOnlySchedule(input)) {
    const refresh = fieldsOf(fieldsOf(fields.get("settings")).get("schedule")).get("refresh");
    return {
      question: `Give ${place} a schedule, running ${nameInWords(String(refresh)).toLowerCase()}?`,
      effect: "The schedule stays off until you switch it on.",
      details:
        "Dipper adds the schedule to client.yaml as you, then Dagster reads that file again.",
    };
  }
  const of = typeof table === "string" ? `${table} of ${place}` : place;
  return {
    question: `Change ${listed(names)} of ${of}?`,
    effect: `${lines}\n\nWhat is loaded already stays as it is. The next load uses the change.`,
    details: "Dipper changes client.yaml as you, then Dagster reads that file again.",
  };
}

function connectionNameWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const place = `${String(fields.get("source"))}.${String(fields.get("connection"))}`;
  const name = fields.get("name");
  return {
    question: typeof name === "string" ? `Call ${place} “${name}”?` : `Take the name off ${place}?`,
    effect: "Everyone sees the change with its loads and key. Nothing loads again.",
    details: "Dipper saves the name in the workspace's settings as you.",
  };
}

/** A macro reaches every model that uses it, in a check too, so the question says where to read it. */
function projectWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Save a draft of ${String(fields.get("file"))}?`,
    effect:
      "Only the draft changes. The tables people read stay as they are until it is published. The new text is under Details.",
    details: "A check then builds the whole dbt project with it, away from the tables people read.",
  };
}

/** The wording of each command that changes settings, by its name. */
export const SETTINGS_WORDINGS: Readonly<Record<string, Worded>> = {
  "settings.set": workspaceWording,
  "theme.palette.set": paletteWording,
  "dbt.project.edit": projectWording,
  "dbt.project.check": (input) => ({
    question: `Check project commit ${String(fieldsOf(input).get("commit")).slice(0, 12)}?`,
    effect:
      "Dipper builds and tests the project in scratch schemas with the current source settings. Nothing is published.",
    details: "The check uses warehouse compute and replaces any earlier check of this commit.",
  }),
  "dbt.project.publish": (input) => ({
    question: `Publish project commit ${String(fieldsOf(input).get("commit")).slice(0, 12)}?`,
    effect:
      "Dipper makes the checked project live and starts Build models. Future builds use this project even if the first build fails.",
    details: `Review the scratch results for run ${String(fieldsOf(input).get("check"))} before publishing.`,
  }),
  "source.set": sourceWording,
  "source.table.set": sourceWording,
  "source.connection.name.set": connectionNameWording,
};
