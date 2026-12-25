// A scatter plot's axes, changed by hand (concept/apps.md#hand-edits): each linear, or
// logarithmic so a few very large values don't crowd the rest together.
import type { AxisScale, ScatterComponent } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { Segmented, type Choice } from "../segmented.tsx";

const SCALES: readonly Choice<AxisScale>[] = [
  { value: "linear", label: "Linear", hint: "Equal steps take equal room" },
  { value: "log", label: "Logarithmic", hint: "Each power of ten takes the same room" },
];

const AXES = [
  { field: "x_scale", name: "X axis" },
  { field: "y_scale", name: "Y axis" },
] as const;

interface AxisScalesProps {
  readonly component: ScatterComponent;
  readonly edit: SendOp;
}

export function AxisScales({ component, edit }: AxisScalesProps): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      {AXES.map(({ field, name }) => (
        <div key={field} className="flex items-center justify-between gap-2">
          <span className="text-caption text-fg-2">{name}</span>
          <Segmented
            label={`${name} scale`}
            choices={SCALES}
            value={component[field] ?? "linear"}
            onChange={(scale) => {
              // Linear is the plot's own, so it is left out of the file.
              void edit(update(component.id, { [field]: scale === "log" ? scale : null }));
            }}
          />
        </div>
      ))}
      <p className="text-caption text-fg-2">
        Logarithmic spreads out points that a few very large values crowd together. Every value on
        the axis must be above zero.
      </p>
    </div>
  );
}
