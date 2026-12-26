// A scatter plot's reference lines, changed by hand (concept/apps.md#hand-edits): the lines up
// from its x axis and the lines across from its y axis, each list as a series chart's.
import {
  hasSection,
  type DatasetResult,
  type ReferenceLine,
  type ScatterComponent,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { LineList, typicalOf } from "./reference-lines.tsx";

const AXES = [
  { axis: "x", name: "X axis" },
  { axis: "y", name: "Y axis" },
] as const;

interface ScatterLinesProps {
  readonly component: ScatterComponent;
  readonly result: DatasetResult | undefined;
  readonly edit: SendOp;
}

/** One axis's lines changed, without the names of sections the lines no longer make. */
function withLines(
  { reference_lines: held, sections = [] }: ScatterComponent,
  axis: "x" | "y",
  lines: readonly ReferenceLine[],
): Record<string, unknown> {
  const { [axis]: _old, ...other } = held ?? {};
  const next = lines.length === 0 ? other : { ...other, [axis]: lines };
  const none = Object.keys(next).length === 0;
  const kept = none ? [] : sections.filter((section) => hasSection(next, section));
  return {
    reference_lines: none ? null : next,
    ...(kept.length === sections.length ? {} : { sections: kept.length === 0 ? null : kept }),
  };
}

export function ScatterLines({ component, result, edit }: ScatterLinesProps): ReactNode {
  return AXES.map(({ axis, name }) => (
    <div key={axis} role="group" aria-label={name} className="flex flex-col gap-2">
      <span className="text-caption text-fg-2">{name}</span>
      <LineList
        lines={component.reference_lines?.[axis] ?? []}
        name={name}
        typical={typicalOf(result, component[axis])}
        onSave={async (lines) => edit(update(component.id, withLines(component, axis, lines)))}
      />
    </div>
  ));
}
