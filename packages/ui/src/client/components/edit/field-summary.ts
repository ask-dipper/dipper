// What the Edit menu's list of a component's columns or measures says about each one
// (concept/apps.md#hand-edits): its name, what it takes by hand, and a short summary of what it
// sets, so the list reads without opening every field.
import {
  styleOf,
  table as tableKind,
  type Component,
  type Formats as Formatted,
  type NumberFormat,
} from "@dipper/core/browser";
import { fieldLabel, type ShownField } from "./fields.ts";

/** What a field can change by hand, besides its name. */
export interface Takes {
  /** A number format, in the component's `formats`. */
  readonly format: boolean;
  /** Whether its text wraps, in a table's `cells`. */
  readonly wrap: boolean;
  /** A width of its own, in a table's `cells`. */
  readonly width: boolean;
}

/** What the field takes: a format for a number on a chart or table, and wrapping for a table's text. */
export function takesOf(component: Component, { name, column }: ShownField): Takes {
  const table = tableKind.is(component);
  const number = column === undefined || column.type === "number";
  const pictured = table && component.cells?.[name]?.show === "image";
  return {
    // Only a chart or a table lists its fields, and each takes `formats`.
    format: number,
    wrap: table && column?.type === "string" && !pictured,
    width: table,
  };
}

/** The field's name as the component shows it: its label, else the model's. */
export function shownName(component: Component, field: ShownField): string {
  const labels = "labels" in component ? component.labels : undefined;
  return labels?.[field.name] ?? fieldLabel(field);
}

export type Kind = "currency" | "percent" | "number" | "time" | "text";

/** The field's own number format, in the component's `formats`, if it sets one. */
export function ownFormat(component: Component, name: string): NumberFormat | undefined {
  const formats: Formatted["formats"] = "formats" in component ? component.formats : undefined;
  return formats?.[name];
}

/** The number format the whole component sets, if it sets one. */
export function wholeFormat(component: Component): NumberFormat | undefined {
  return "format" in component ? component.format : undefined;
}

/** What kind of value the field holds, for the small mark beside its name. */
export function kindOf(component: Component, { name, column }: ShownField): Kind {
  if (column?.type === "time") {
    return "time";
  }
  if (column !== undefined && column.type !== "number") {
    return "text";
  }
  return (
    ownFormat(component, name)?.style ?? wholeFormat(component)?.style ?? styleOf(column?.format)
  );
}

const SYMBOLS = { currency: "$", number: "#", percent: "%" } as const;

/** A format in a few characters, such as "$ · 2 dp · K/M/B". */
function formatSummary({ style, decimals, compact }: NumberFormat): string[] {
  return [
    ...(style === undefined ? [] : [SYMBOLS[style]]),
    ...(decimals === undefined ? [] : [`${String(decimals)} dp`]),
    ...(compact === true ? ["K/M/B"] : []),
  ];
}

/** What the field sets that differs from how it would show on its own, or "" for nothing. */
export function summaryOf(component: Component, field: ShownField): string {
  const { name } = field;
  const format = ownFormat(component, name);
  const display = tableKind.is(component) ? component.cells?.[name] : undefined;
  const takes = takesOf(component, field);
  return [
    ...(format === undefined ? [] : formatSummary(format)),
    ...(takes.wrap && display?.wrap === false ? ["One line"] : []),
    ...(display?.width === undefined ? [] : [`${String(display.width)} px`]),
  ].join(" · ");
}
