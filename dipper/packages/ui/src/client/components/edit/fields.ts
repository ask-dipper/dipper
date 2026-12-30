// The fields a component shows that an editor can name and format by hand
// (concept/apps.md#hand-edits): a chart's measures, a scatter plot's two axes, and a table's columns.
import type { Column, Component, DatasetResult } from "@dipper/core/browser";
import { columnLabel } from "../../data/format.ts";

/** A field a component shows, with the dataset's column for it once that has loaded. */
export interface ShownField {
  readonly name: string;
  readonly column: Column | undefined;
}

/** The field's name as the model writes it, or its own until its column has loaded. */
export const fieldLabel = ({ name, column }: ShownField): string =>
  column === undefined ? name : columnLabel(column);

function valueFields(component: Extract<Component, { value: string }>): string[] {
  return component.type === "map"
    ? [component.value, ...(component.metrics ?? [])]
    : [component.value];
}

/** The names of the fields the component shows, or none for a kind that names none. */
function namesOf(component: Component, result: DatasetResult | undefined): readonly string[] {
  if (component.type === "combo") {
    return [...component.bars, ...component.lines];
  }
  if (component.type === "table") {
    return component.columns ?? result?.columns.map(({ name }) => name) ?? [];
  }
  if ("value" in component) {
    return valueFields(component);
  }
  if (component.type === "scatter") {
    return [component.x, component.y];
  }
  // A series chart's measures.
  return "y" in component ? component.y : [];
}

/**
 * What the component measures, the main number first: a KPI's own, and a scatter plot's height
 * before its x. None for a kind that names none, such as custom code or a table of every column.
 */
export function measuresShown(component: Component): readonly string[] {
  if (component.type === "kpi") {
    return [component.field];
  }
  return component.type === "scatter" ? [component.y, component.x] : namesOf(component, undefined);
}

/** The fields the component shows, in its order, each with its column in the dataset. */
export function shownFields(component: Component, result: DatasetResult | undefined): ShownField[] {
  return namesOf(component, result).map((name) => ({
    name,
    column: result?.columns.find((column) => column.name === name),
  }));
}

/** What a format's sample shows when the dataset has no number to show it on yet. */
const NO_SAMPLE = 1234.5;

/** The field's first number in the dataset, to write a format on. */
export function sampleOf(result: DatasetResult | undefined, field: string): number {
  const value = result?.current.rows.map((row) => row[field]).find((v) => typeof v === "number");
  return typeof value === "number" ? value : NO_SAMPLE;
}
