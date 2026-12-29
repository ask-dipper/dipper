// What a cube's draft shows once opened on the Data page (concept/interface.md#drafts-in-the-app),
// beside a segment's card from the chat: a dimension shows what it reads and who sees it, and who
// sees the cube shows who sees each metric and dimension now and after, and what stops showing.
import type {
  AudiencePreviewResult,
  CubeEditPreviewResult,
  KeptDimensionDraft,
  ReviewPreviewResult,
} from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Period } from "../../chat/draft-card.tsx";
import { FileChanges } from "./draft-changes.tsx";
import { columnLabel, counted, formatCell, formatCount } from "../../data/format.ts";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

/** Groups as people read them: everyone as Everyone, and none as Nobody. */
function groupsText(groups: readonly string[]): string {
  if (groups.length === 0) {
    return "Nobody";
  }
  return groups.map((group) => (group === "everyone" ? "Everyone" : group)).join(", ");
}

/** Labelled lines of what the author wrote, in the sunken box a draft's card uses. */
function Definition({ lines }: { lines: readonly (readonly [string, string])[] }): ReactNode {
  return (
    <dl className="flex flex-col gap-2 rounded-chip bg-sunken px-3 py-2.5">
      {lines.map(([label, text]) => (
        <div key={label} className="flex flex-col gap-0.5">
          <dt className="text-caption font-medium text-fg-3">{label}</dt>
          <dd className="text-label leading-snug break-words text-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A dimension's draft: its title and meaning, the column or SQL it reads, and who sees it. */
export function DimensionDraftView({ kept }: { kept: KeptDimensionDraft }): ReactNode {
  const say = useWording(DATA);
  const { definition } = kept;
  const reads: readonly [string, string] =
    definition.column === undefined
      ? [say("dimensionSql"), definition.sql ?? ""]
      : ["Reads column", definition.column];
  return (
    <div className="flex flex-col gap-4 text-body">
      <header className="flex flex-col gap-1">
        <h3 className="text-lead font-semibold text-foreground">{definition.title}</h3>
        {definition.description === undefined ? null : (
          <p className="text-label text-pretty text-fg-2">{definition.description}</p>
        )}
      </header>
      <Definition
        lines={[
          ["Name", kept.name],
          reads,
          [
            "Who sees it",
            definition.groups === undefined
              ? "Every group that may read its column"
              : groupsText(definition.groups),
          ],
        ]}
      />
      {definition.pii === false ? (
        <p className="text-label text-pretty text-fg-2">{say("dimensionUnmasks")}</p>
      ) : null}
    </div>
  );
}

/** Who sees each metric, dimension, and segment of the cube now, and after the draft is published. */
function Members({ members }: Pick<AudiencePreviewResult, "members">): ReactNode {
  return (
    <table className="w-full text-left text-label">
      <thead className="text-caption text-fg-3">
        <tr>
          <th className="py-1.5 pr-3 font-medium">Field</th>
          <th className="py-1.5 pr-3 font-medium">Now</th>
          <th className="py-1.5 font-medium">After</th>
        </tr>
      </thead>
      <tbody>
        {members.map(({ name, title, before, after }) => (
          <tr key={name} className="border-t border-line-faint align-top">
            <td className="py-1.5 pr-3 font-medium text-foreground">{title}</td>
            <td className="py-1.5 pr-3 text-fg-2">{groupsText(before)}</td>
            <td className="py-1.5 text-fg-2">{groupsText(after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The draft of who sees a cube: the change in words, each field now and after, and what stops showing. */
export function AccessDraftView({ preview }: { preview: AudiencePreviewResult }): ReactNode {
  const { warnings, members, uses, loses } = preview;
  return (
    <div className="flex flex-col gap-4 text-body">
      {warnings.map((warning) => (
        <p key={warning} className="text-label text-pretty text-fg-2">
          {warning}
        </p>
      ))}
      <Members members={members} />
      {uses.length === 0 ? null : (
        <p className="text-label text-pretty text-fg-2">
          Stops showing for {groupsText(loses)}: {uses.join(", ")}.
        </p>
      )}
    </div>
  );
}

type Reviewed = ReviewPreviewResult["columns"][number];

/** What a review says of one column beside whether it is personal, such as "date, unique". */
function factsText({ type, unique, relates_to: related }: Reviewed): string {
  return [
    ...(type === undefined ? [] : [type]),
    ...(unique === true ? ["unique"] : []),
    ...(related === undefined ? [] : [`points at ${related.cube}.${related.column}`]),
  ].join(", ");
}

/** A review of a cube's columns: its warnings, and what it records of each with its filled rows. */
export function ReviewDraftView({ preview }: { preview: ReviewPreviewResult }): ReactNode {
  const { warnings, columns, counts, rows } = preview;
  const filled = new Map(counts.map((each) => [each.name, each.filled]));
  return (
    <div className="flex flex-col gap-4 text-body">
      {warnings.map((warning) => (
        <p key={warning} className="text-label text-pretty text-fg-2">
          {warning}
        </p>
      ))}
      <table className="w-full text-left text-label">
        <caption className="pb-1 text-left text-caption text-fg-3">
          {counted(rows, "row")} in the cube
        </caption>
        <thead className="text-caption text-fg-3">
          <tr>
            <th className="py-1.5 pr-3 font-medium">Column</th>
            <th className="py-1.5 pr-3 font-medium">Personal data</th>
            <th className="py-1.5 text-right font-medium">With a value</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((column) => (
            <tr key={column.name} className="border-t border-line-faint align-top">
              <td className="py-1.5 pr-3 break-words">
                <span className="font-medium text-foreground">{column.name}</span>
                <span className="block text-caption text-fg-3">{factsText(column)}</span>
              </td>
              <td className="py-1.5 pr-3 text-fg-2">{column.pii ? "Yes" : "No"}</td>
              <td className="py-1.5 text-right text-fg-2 tabular-nums">
                {formatCount(filled.get(column.name) ?? 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Changed = CubeEditPreviewResult["numbers"][number];

/** What stands in for a number one side doesn't have: the metric isn't there, or Cube can't run it. */
function absentText(change: Changed["change"], side: "before" | "after"): string {
  const gone = side === "before" ? change === "added" : change === "removed";
  return gone ? "Not defined" : "Unavailable";
}

/** Which metrics these are, beside the period, where that isn't plain from the numbers. */
function AboutNumbers({ numbers }: { numbers: Changed }): ReactNode {
  const { change, segment } = numbers;
  return (
    <>
      {segment === undefined ? null : ` · Only rows in ${segment}`}
      {change === "reached" ? " · A calculation or source it uses changed" : null}
    </>
  );
}

/** One cube's moved metrics over the preview's period: each as it is now, and after the draft. */
function ChangedNumbers({ numbers }: { numbers: Changed }): ReactNode {
  const { before, after, days, change } = numbers;
  const [now] = before?.total.rows ?? [];
  const [next] = after?.total.rows ?? [];
  const columns = (after ?? before)?.total.columns ?? [];
  return (
    <table className="w-full text-left text-label">
      <caption className="pb-1 text-left text-caption text-fg-3">
        <Period days={days} />
        <AboutNumbers numbers={numbers} />
      </caption>
      <thead className="text-caption text-fg-3">
        <tr>
          <th className="py-1.5 pr-3 font-medium">Metric</th>
          <th className="py-1.5 pr-3 text-right font-medium">Now</th>
          <th className="py-1.5 text-right font-medium">After</th>
        </tr>
      </thead>
      <tbody>
        {columns.map((column) => (
          <tr key={column.name} className="border-t border-line-faint">
            <td className="py-1.5 pr-3 font-medium text-foreground">{columnLabel(column)}</td>
            <td className="py-1.5 pr-3 text-right text-fg-2 tabular-nums">
              {before === null
                ? absentText(change, "before")
                : formatCell(now?.[column.name] ?? null, column)}
            </td>
            <td className="py-1.5 text-right text-foreground tabular-nums">
              {after === null
                ? absentText(change, "after")
                : formatCell(next?.[column.name] ?? null, column)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** An edit of a cube's file: its warnings, what it changes and what uses it, the numbers it moves, and its lines. */
export function EditDraftView({ preview }: { preview: CubeEditPreviewResult }): ReactNode {
  const { warnings, changes, uses, numbers, noNumbers, files } = preview;
  return (
    <div className="flex flex-col gap-4 text-label text-pretty text-fg-2">
      {warnings.map((warning) => (
        <p key={warning}>{warning}</p>
      ))}
      <ul className="flex flex-col gap-1 text-foreground">
        {changes.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {numbers.map((each) => (
        <ChangedNumbers
          key={`${each.cube} ${each.change} ${each.segment ?? each.metrics.join(",")}`}
          numbers={each}
        />
      ))}
      {noNumbers.length === 0 ? null : (
        <section className="flex flex-col gap-1">
          <h3 className="text-caption font-medium text-fg-3">Without numbers</h3>
          {noNumbers.map((why) => (
            <p key={why}>{why}</p>
          ))}
        </section>
      )}
      {uses.length === 0 ? null : <p>{uses.join(" ")}</p>}
      <FileChanges files={files} />
    </div>
  );
}
