// The waterfall across the top of a full-page driver tree: one bar per visible leaf driver, in
// the root's units, ending on the net change. Clicking a driver's bar selects its node.
import type { ResolvedDriverNode } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { formatImpact, formatRootDelta, nodeTitle } from "./format.ts";
import type { WaterfallStep } from "./waterfall.ts";

/** The room the waterfall takes at the top of the canvas, with its margin. */
export const WATERFALL_RESERVE = 144;

type Tone = "good" | "bad" | "neutral";

function toneOf(value: number, root: ResolvedDriverNode): Tone {
  if (root.direction === "neutral" || Math.abs(value) <= 1e-12) {
    return "neutral";
  }
  return value > 0 === (root.direction === "up_is_good") ? "good" : "bad";
}

const BAR_CLASS: Readonly<Record<Tone, string>> = {
  good: "bg-good",
  bad: "bg-bad",
  neutral: "bg-fg-3",
};
const TEXT_CLASS: Readonly<Record<Tone, string>> = {
  good: "text-good",
  bad: "text-bad",
  neutral: "text-fg-2",
};

interface Scale {
  readonly low: number;
  readonly span: number;
}

function scaleOf(steps: readonly WaterfallStep[]): Scale {
  const points = steps.flatMap((step) => [step.start, step.end]);
  const low = Math.min(0, ...points);
  const high = Math.max(0, ...points);
  return { low, span: Math.max(high - low, 1e-9) };
}

/** How far up the plot a value sits, as a percentage. */
function heightOf(value: number, scale: Scale): number {
  return ((value - scale.low) / scale.span) * 100;
}

function StepPlot({
  step,
  scale,
  tone,
  amount,
}: {
  readonly step: WaterfallStep;
  readonly scale: Scale;
  readonly tone: Tone;
  readonly amount: string;
}): ReactNode {
  const bottom = heightOf(Math.min(step.start, step.end), scale);
  const top = heightOf(Math.max(step.start, step.end), scale);
  const isTotal = step.kind === "total";
  return (
    <span className="relative block h-[56px]">
      <span
        className="absolute inset-x-0 border-t border-border"
        style={{ bottom: `${String(heightOf(0, scale))}%` }}
        aria-hidden="true"
      />
      <span
        className={cn(
          "absolute inset-x-[18%] min-h-0.5 rounded-[3px]",
          isTotal ? "bg-fg-2" : BAR_CLASS[tone],
          step.kind === "rest" || step.kind === "unattributed" ? "opacity-60" : "",
        )}
        style={{ bottom: `${String(bottom)}%`, height: `${String(top - bottom)}%` }}
        aria-hidden="true"
      />
      <span
        className={cn(
          "absolute inset-x-0 pb-0.5 text-center text-xs font-semibold tabular-nums",
          isTotal ? "text-foreground" : TEXT_CLASS[tone],
        )}
        style={{ bottom: `${String(top)}%` }}
      >
        {amount}
      </span>
    </span>
  );
}

const STEP_FRAME = "block min-w-0 max-w-[168px] flex-1 rounded-md pt-5 text-left";

function StepColumn({
  step,
  scale,
  root,
  isSelected,
  onSelectNode,
}: {
  readonly step: WaterfallStep;
  readonly scale: Scale;
  readonly root: ResolvedDriverNode;
  readonly isSelected: boolean;
  readonly onSelectNode: (nodeId: string) => void;
}): ReactNode {
  const amount = formatImpact(step.value, root);
  const body = (
    <>
      <StepPlot step={step} scale={scale} tone={toneOf(step.value, root)} amount={amount} />
      <span
        title={step.label}
        className={cn(
          "mt-1.5 line-clamp-2 block h-[28px] px-1 text-center text-[11px] leading-[14px]",
          step.kind === "total" ? "font-semibold text-foreground" : "text-fg-2",
        )}
      >
        {step.label}
      </span>
    </>
  );
  const { nodeId } = step;
  if (nodeId === undefined) {
    return <div className={STEP_FRAME}>{body}</div>;
  }
  return (
    <button
      type="button"
      aria-label={`${step.label}: ${amount}`}
      aria-pressed={isSelected}
      onClick={() => {
        onSelectNode(nodeId);
      }}
      className={cn(
        STEP_FRAME,
        "cursor-pointer outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring",
        isSelected ? "bg-hover" : "",
      )}
    >
      {body}
    </button>
  );
}

export function Waterfall({
  root,
  steps,
  selectedNodeId,
  onSelectNode,
}: {
  readonly root: ResolvedDriverNode;
  readonly steps: readonly WaterfallStep[];
  readonly selectedNodeId?: string | undefined;
  readonly onSelectNode: (nodeId: string) => void;
}): ReactNode {
  const scale = scaleOf(steps);
  return (
    <div
      data-slot="driver-waterfall"
      data-node-interactive="true"
      role="group"
      aria-label={`What changed ${nodeTitle(root)}`}
      className="absolute inset-x-3 top-3 z-20 flex h-[124px] cursor-default items-stretch gap-4 rounded-card bg-card px-4 py-2 shadow-card"
    >
      <div className="flex w-44 shrink-0 flex-col justify-center">
        <span className="line-clamp-2 text-[13px] leading-snug font-medium text-fg-2">
          {`${nodeTitle(root)} change`}
        </span>
        <span
          className={cn(
            "mt-1 text-[24px] leading-none font-bold tracking-tight tabular-nums",
            TEXT_CLASS[root.sentiment],
          )}
        >
          {formatRootDelta(root) ?? "–"}
        </span>
        <span className="mt-1 text-xs text-fg-3">vs prior period</span>
      </div>
      <div className="flex min-w-0 flex-1 items-stretch">
        {steps.map((step) => (
          <StepColumn
            key={step.id}
            step={step}
            scale={scale}
            root={root}
            isSelected={step.nodeId !== undefined && step.nodeId === selectedNodeId}
            onSelectNode={onSelectNode}
          />
        ))}
      </div>
    </div>
  );
}
