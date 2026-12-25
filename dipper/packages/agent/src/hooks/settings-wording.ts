// What the agent asks before it changes a setting of the workspace, its chart palette, a source
// that is on, or the dbt project's own files, in Dipper's own words: which settings, and their new values (concept/settings.md).
import { fieldsOf, givesOnlySchedule, listed } from "@dipper/core";
import { cadenceInWords } from "@dipper/core/browser";
import type { Worded, Wording } from "./approval.ts";

/** Each setting the call names with its new value, one a line. */
function valuesOf(input: unknown): { names: string[]; lines: string } {
  const settings = [...fieldsOf(fieldsOf(input).get("settings"))];
  return {
    names: settings.map(([name]) => name),
    lines: settings
      .map(([name, value]) =>
        value === null ? `${name}: taken out` : `${name}: ${JSON.stringify(value)}`,
      )
      .join("\n"),
  };
}

function workspaceWording(input: unknown): Wording {
  const { names, lines } = valuesOf(input);
  return {
    question: `Change ${listed(names)} for the whole workspace?`,
    allowing: `${lines}\n\nDipper checks the whole file, then saves the change as you.`,
  };
}

function paletteWording(input: unknown): Wording {
  const palette = fieldsOf(input).get("palette");
  return {
    question: "Change the colors of every chart in the workspace?",
    allowing: Array.isArray(palette)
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
      question: `Give ${place} a schedule, running ${cadenceInWords(String(refresh)).toLowerCase()}?`,
      allowing:
        "Dipper adds the schedule to client.yaml as you, then Dagster loads it again. The schedule stays off until you switch it on.",
    };
  }
  const of = typeof table === "string" ? `${table} of ${place}` : place;
  return {
    question: `Change ${listed(names)} of ${of}?`,
    allowing: `${lines}\n\nDipper changes client.yaml as you, then Dagster loads the client again. What is loaded already stays as it is, and the next load uses the change.`,
  };
}

/** A macro reaches every model that uses it, in a check too, so the whole change is shown. */
function projectWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const edits = fields.get("edits");
  const text = fields.get("text");
  const shown = Array.isArray(edits)
    ? edits
        .map((edit: unknown) => fieldsOf(edit))
        .map((edit) => `Replace:\n${String(edit.get("old"))}\nWith:\n${String(edit.get("new"))}`)
        .join("\n\n")
    : String(text);
  return {
    question: `Save a draft of ${String(fields.get("file"))}?`,
    allowing: `${shown}\n\nOnly the draft changes. A check then builds the whole dbt project with it, away from the tables people read.`,
  };
}

/** The wording of each command that changes settings, by its name. */
export const SETTINGS_WORDINGS: Readonly<Record<string, Worded>> = {
  "settings.set": workspaceWording,
  "theme.palette.set": paletteWording,
  "dbt.project.edit": projectWording,
  "source.set": sourceWording,
  "source.table.set": sourceWording,
};
