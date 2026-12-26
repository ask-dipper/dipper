import {
  boundOf,
  columnLabel,
  formatsOf,
  numberFormatOf,
  styleOf,
  table,
  withLabels,
  type Column,
  type DataComponent,
} from "@dipper/contracts";
import type { Drawn } from "./check-result.ts";
import { cutHeading } from "./heading-fit.ts";

interface Display {
  readonly component: DataComponent;
  readonly columns: readonly Column[];
}

function suggestedUnit(name: string): string | undefined {
  if (/(?:^|[._])(?:rate|ratio|share|pct|percent)$/iu.test(name)) {
    return "percent if the value is a fraction";
  }
  if (/(?:^|[._])(?:revenue|spend|sales|cost|cogs|amount|price|profit|aov)$/iu.test(name)) {
    return "currency if the value is money";
  }
  return undefined;
}

function checkLabel(component: DataComponent, column: Column, warnings: string[]): void {
  const label = columnLabel(column);
  if (table.is(component)) {
    const warning = cutHeading(component.cells, column.name, label);
    if (warning !== undefined) {
      warnings.push(warning);
    }
  }
  if (/^[\w.]+_[\w.]+$/u.test(label)) {
    warnings.push(`${column.name}: replace the raw label “${label}” with a readable title.`);
  }
}

function checkNumber(component: DataComponent, column: Column, warnings: string[]): void {
  const set = numberFormatOf(formatsOf(component), column.name);
  const unit = suggestedUnit(column.name);
  if (unit !== undefined && set?.style === undefined && column.format === undefined) {
    warnings.push(`${column.name}: no unit declared. Check the source and set ${unit}.`);
  }
  if ((set?.decimals ?? 0) > 3) {
    warnings.push(`${column.name}: check whether more than three decimal places are needed.`);
  }
}

const SERIES_KINDS = new Set<DataComponent["type"]>([
  "line",
  "bar",
  "stacked_bar",
  "area",
  "stacked_area",
]);

function effectiveStyle(component: DataComponent, column: Column): string {
  return numberFormatOf(formatsOf(component), column.name)?.style ?? styleOf(column.format);
}

function axisStyles(component: DataComponent, columns: readonly Column[]): string[] {
  return [...new Set(columns.map((column) => effectiveStyle(component, column)))];
}

function checkMixedUnits(
  component: DataComponent,
  shown: readonly Column[],
  warnings: string[],
): void {
  if (!SERIES_KINDS.has(component.type)) {
    return;
  }
  // A numeric x is the axis the values are drawn over, not one of them.
  const x = "x" in component ? component.x : undefined;
  const numbers = shown.filter((column) => column.type === "number" && column.name !== x);
  const rightSet = new Set(
    component.type === "line" && component.right !== undefined ? component.right : [],
  );
  const leftStyles = axisStyles(
    component,
    numbers.filter((column) => !rightSet.has(column.name)),
  );
  const rightStyles = axisStyles(
    component,
    numbers.filter((column) => rightSet.has(column.name)),
  );
  const advice =
    component.type === "line"
      ? "Put one unit on right or split into separate charts."
      : "Use a combo chart or split into separate charts.";
  if (leftStyles.length >= 2) {
    warnings.push(`Mixes ${leftStyles.join(" and ")} units on the left axis. ${advice}`);
  }
  if (rightStyles.length >= 2) {
    warnings.push(`Mixes ${rightStyles.join(" and ")} units on the right axis. ${advice}`);
  }
}

/** Compare only fields actually drawn, in page order rather than query completion order. */
export function checkPresentation(rows: Drawn[], displays: ReadonlyMap<string, Display>): Drawn[] {
  const seen = new Map<string, { id: string; format: string }>();
  return rows.map((row) => {
    const display = displays.get(row.id);
    if (row.state !== "drawn" || !display) {
      return row;
    }
    const { component, columns } = display;
    const names = new Set(boundOf(component).shown(columns));
    const shown = withLabels(
      columns.filter((c) => names.has(c.name)),
      "labels" in component ? component.labels : undefined,
    );
    const warnings = [...(row.warnings ?? [])];
    for (const column of shown) {
      checkLabel(component, column, warnings);
      if (column.type === "number") {
        checkNumber(component, column, warnings);
        compareFormats(component, column, seen, warnings);
      }
    }
    checkMixedUnits(component, shown, warnings);
    return warnings.length ? { ...row, warnings } : row;
  });
}

function compareFormats(
  component: DataComponent,
  column: Column,
  seen: Map<string, { id: string; format: string }>,
  warnings: string[],
): void {
  const key = column.name.includes(".") ? column.name : `${component.dataset}:${column.name}`;
  const set = numberFormatOf(formatsOf(component), column.name);
  const format = `${set?.style ?? styleOf(column.format)} (${String(set?.decimals ?? "auto")} decimals)`;
  const previous = seen.get(key);
  if (!previous) {
    seen.set(key, { id: component.id, format });
  } else if (previous.format !== format) {
    warnings.push(
      `${column.name}: this card uses ${format}, but ${previous.id} uses ${previous.format}. Check that the difference is intentional.`,
    );
  }
}
