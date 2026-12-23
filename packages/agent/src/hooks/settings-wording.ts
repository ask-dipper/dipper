// What the agent asks before it changes a setting of the workspace, its chart palette, or a source
// that is on, in Dipper's own words: which settings, and their new values (concept/settings.md).
import { listed } from "@dipper/core";
import { fieldsOf } from "../conversations/write-input.ts";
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
  const of = typeof table === "string" ? `${table} of ${place}` : place;
  return {
    question: `Change ${listed(names)} of ${of}?`,
    allowing: `${lines}\n\nDipper changes client.yaml as you, then Dagster loads the client again. What is loaded already stays as it is, and the next load uses the change.`,
  };
}

/** The wording of each command that changes settings, by its name. */
export const SETTINGS_WORDINGS: Readonly<Record<string, Worded>> = {
  "settings.set": workspaceWording,
  "theme.palette.set": paletteWording,
  "source.set": sourceWording,
  "source.table.set": sourceWording,
};
