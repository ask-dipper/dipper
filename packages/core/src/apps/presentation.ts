import {
  boundOf,
  columnLabel,
  numberFormatOf,
  styleOf,
  withLabels,
  type Column,
  type DataComponent,
} from "@dipper/contracts";
import type { Drawn } from "./check-result.ts";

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

function checkColumn(component: DataComponent, column: Column, warnings: string[]): void {
  const label = columnLabel(column);
  if (/^[\w.]+_[\w.]+$/u.test(label)) {
    warnings.push(`${column.name}: replace the raw label “${label}” with a readable title.`);
  }
  if (column.type !== "number") {
    return;
  }
  const set = numberFormatOf(component, column.name);
  const unit = suggestedUnit(column.name);
  if (unit !== undefined && set?.style === undefined && column.format === undefined) {
    warnings.push(`${column.name}: no unit declared. Check the source and set ${unit}.`);
  }
  if ((set?.decimals ?? 0) > 3) {
    warnings.push(`${column.name}: check whether more than three decimal places are needed.`);
  }
}

function kpiWarnings(row: Drawn, shown: readonly Column[]): string[] {
  if (row.type !== "kpi" || (row.rows ?? 0) <= 1 || shown[0]?.type !== "number") {
    return [];
  }
  return [
    "This KPI shows only the first row. For a period total, use a dataset with one row per period.",
  ];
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
    const warnings = kpiWarnings(row, shown);
    for (const column of shown) {
      checkColumn(component, column, warnings);
      if (column.type === "number") {
        compareFormats(component, column, seen, warnings);
      }
    }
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
  const set = numberFormatOf(component, column.name);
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
