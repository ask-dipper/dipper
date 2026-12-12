import type { BarSelection, DriverNodeSelection } from "@dipper/agent/browser";
import { ChartLineIcon, ChartNoAxesColumnIcon, GitForkIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CHIP_CLASS } from "./chip-class.ts";

interface SelectionChipProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly removeLabel: string;
  readonly onRemove?: (() => void) | undefined;
}

function SelectionChip({ icon, label, removeLabel, onRemove }: SelectionChipProps): ReactNode {
  return (
    <span className={`${CHIP_CLASS} inline-flex max-w-full items-center gap-1.5 text-[13px]`}>
      {icon}
      <span className="min-w-0 truncate" title={label}>
        {label}
      </span>
      {onRemove === undefined ? null : (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="shrink-0 rounded p-0.5 hover:bg-hover"
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      )}
    </span>
  );
}

interface BarChipProps {
  readonly bar: BarSelection;
  readonly onRemove?: () => void;
}

/** The chart supplies a readable label that already names the selection and period. */
export function BarChip({ bar, onRemove }: BarChipProps): ReactNode {
  const Icon = bar.point === undefined ? ChartNoAxesColumnIcon : ChartLineIcon;
  return (
    <SelectionChip
      icon={<Icon aria-hidden className="size-3.5 shrink-0" />}
      label={bar.label}
      removeLabel={bar.point === undefined ? "Remove bar selection" : "Remove point selection"}
      onRemove={onRemove}
    />
  );
}

interface NodeChipProps {
  readonly node: DriverNodeSelection;
  readonly onRemove?: () => void;
}

/** The driver tree supplies a readable label naming the node, subtitle, and period. */
export function NodeChip({ node, onRemove }: NodeChipProps): ReactNode {
  return (
    <SelectionChip
      icon={<GitForkIcon aria-hidden className="size-3.5 shrink-0" />}
      label={node.label}
      removeLabel="Remove node selection"
      onRemove={onRemove}
    />
  );
}
