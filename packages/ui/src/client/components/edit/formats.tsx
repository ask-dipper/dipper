// A KPI's number format, set by hand (concept/apps.md#hand-edits). A chart's or a table's formats
// are set per field, where its row in the Edit menu opens (field-detail.tsx).
import type { Component, DatasetResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { update, type SendOp } from "../../layout/edit/context.ts";
import { fieldLabel, sampleOf } from "./fields.ts";
import { FormatField } from "./format-field.tsx";

interface KpiFormatProps {
  readonly component: Extract<Component, { type: "kpi" }>;
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

export function KpiFormat({ component, result, edit }: KpiFormatProps): ReactNode {
  const column = result?.columns.find(({ name }) => name === component.field);
  return (
    <FormatField
      label={fieldLabel({ name: component.field, column })}
      column={column}
      own={component.format}
      sample={sampleOf(result, component.field)}
      onChange={(format) => void edit(update(component.id, { format: format ?? null }))}
    />
  );
}
