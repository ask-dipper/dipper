import type { BarSelection, CustomAppError, DriverNodeSelection } from "@dipper/agent/browser";
import {
  MapPinIcon,
  ChartLineIcon,
  ChartNoAxesColumnIcon,
  GitForkIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { CHIP_CLASS } from "./chip-class.ts";

interface SelectionChipProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly removeLabel?: string;
  readonly wrap?: boolean;
  readonly onRemove?: (() => void) | undefined;
}

function SelectionChip({
  icon,
  label,
  removeLabel,
  onRemove,
  wrap = false,
}: SelectionChipProps): ReactNode {
  const split = wrap ? label.lastIndexOf("\n") : -1;
  const summary = split < 0 ? label : label.slice(0, split);
  return (
    <span className={`${CHIP_CLASS} inline-flex max-w-full items-center gap-1.5 text-label`}>
      {icon}
      <span
        className={
          wrap
            ? "min-w-0 py-0.5 whitespace-normal tabular-nums [overflow-wrap:anywhere]"
            : "min-w-0 truncate"
        }
        title={label}
      >
        {summary}
        {split >= 0 && (
          <span className="block text-caption font-normal text-fg-2">{label.slice(split + 1)}</span>
        )}
      </span>
      {onRemove === undefined ? null : (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className={
            wrap
              ? "grid size-7 shrink-0 place-items-center rounded-md hover:bg-hover"
              : "shrink-0 rounded-mark p-0.5 hover:bg-hover"
          }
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
  const [Icon, kind] =
    bar.metro !== undefined
      ? ([MapPinIcon, bar.metro.level ?? "metro"] as const)
      : bar.point === undefined
        ? ([ChartNoAxesColumnIcon, "bar"] as const)
        : ([ChartLineIcon, "point"] as const);
  return (
    <SelectionChip
      icon={<Icon aria-hidden className="size-3.5 shrink-0" />}
      label={bar.label}
      wrap={bar.metro !== undefined}
      removeLabel={`Remove ${kind} selection`}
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

/** Names the custom app or component whose error was sent beside the person's words. */
export function ErrorChip({ error }: { readonly error: CustomAppError }): ReactNode {
  return (
    <SelectionChip
      icon={<TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />}
      label={`Error from ${error.title}`}
    />
  );
}
