// A new segment's preview (concept/metrics.md#adding-a-segment): which rows the draft would keep,
// before anyone publishes it. The condition and the numbers come from draft.preview's result,
// never from the agent's words.
//
// A segment has no number of its own, so the card leads with the part of its cube's rows it
// keeps, then says that part in the cube's own metrics: 49 of 1,253 orders.
import type { SegmentPreviewResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { columnLabel, formatCell } from "../data/format.ts";
import { DraftCard, NoNumbers, Period } from "./draft-card.tsx";

type Table = NonNullable<SegmentPreviewResult["matched"]>;

/** A part of the whole as people write it: 4%, or 0.4% for a small one. */
function shareText(share: number): string {
  const digits = share < 0.1 ? 1 : 0;
  return share.toLocaleString("en-US", { style: "percent", maximumFractionDigits: digits });
}

/** Each of the cube's metrics over the rows the segment keeps, of the same over every row. */
function Kept({ matched, all }: { readonly matched: Table; readonly all: Table }): ReactNode {
  const [kept] = matched.rows;
  const [every] = all.rows;
  return matched.columns.map((column, index) => (
    <span key={column.name}>
      {index === 0 ? "" : ", "}
      <span className="font-medium text-fg-2 tabular-nums">
        {formatCell(kept?.[column.name] ?? null, column)}
      </span>
      {" of "}
      <span className="tabular-nums">{formatCell(every?.[column.name] ?? null, column)}</span>{" "}
      {columnLabel(column).toLowerCase()}
    </span>
  ));
}

/** The part of the rows the segment keeps, large, over what that is in the cube's metrics. */
function Numbers({ preview }: { readonly preview: SegmentPreviewResult }): ReactNode {
  const { hidden, matched, all, share, days } = preview;
  if (hidden !== undefined || matched === null || all === null) {
    return <NoNumbers why={hidden} />;
  }
  return (
    <div className="flex flex-col gap-1.5">
      {share === null ? null : (
        <p className="text-[32px] leading-none font-semibold tracking-tight tabular-nums">
          {shareText(share)}
        </p>
      )}
      <p className="text-[13px] wrap-anywhere text-fg-3">
        <Kept matched={matched} all={all} />
        {" · "}
        <Period days={days} />
      </p>
    </div>
  );
}

export function SegmentPreviewCard({
  preview,
}: {
  readonly preview: SegmentPreviewResult;
}): ReactNode {
  return (
    <DraftCard
      kind="segment"
      title={preview.title}
      description={preview.description}
      visibleTo={preview.visibleTo}
      warnings={preview.warnings}
      definition={[
        ["Name", preview.name],
        ["Keeps rows where", preview.sql],
      ]}
    >
      <Numbers preview={preview} />
    </DraftCard>
  );
}
