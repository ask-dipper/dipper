// How far along a month's AI limit the spend is: the workspace's, the host's, or a person's own
// (concept/models-and-usage.md#caps).
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

interface Along {
  /** How much of the limit is spent, from 0 to 1. */
  readonly share: number;
  readonly bar: string;
  readonly tone: string;
  readonly says?: string;
}

/** How far along a limit the spend is, once there is a limit. */
export function along(spentUsd: number, limitUsd: number | null): Along | undefined {
  if (limitUsd === null) {
    return undefined;
  }
  if (spentUsd >= limitUsd) {
    const says = "Limit reached, so Dipper isn’t answering";
    return { share: 1, bar: "bg-bad", tone: "text-bad", says };
  }
  const share = spentUsd / limitUsd;
  return share < NEAR
    ? { share, bar: "bg-water-deep", tone: "" }
    : { share, bar: "bg-warning", tone: "text-warning", says: "Close to the limit" };
}

const NEAR = 0.8;

export function SpendBar({ label, share, bar }: Along & { readonly label: string }): ReactNode {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      className="h-1.5 overflow-hidden rounded-full bg-border"
    >
      <div
        className={cn("h-full rounded-full transition-[width] motion-reduce:transition-none", bar)}
        style={{ width: `${String(share * 100)}%` }}
      />
    </div>
  );
}
