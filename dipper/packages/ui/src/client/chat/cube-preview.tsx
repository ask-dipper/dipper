// A new cube's preview (concept/metrics.md#adding-a-cube): what the draft would add and its
// metrics' numbers before anyone publishes it. Everything comes from draft.preview's result, never
// from the agent's words, so the card and the cube can't differ.
//
// It reads top to bottom as a person checks a cube: what one row is and who it is for, each
// metric's number with its last year beside it, what the metrics split by, and then, for whoever
// wants them, each month's numbers, the file, and where in the warehouse the cube reads.
import type { CubePreviewResult } from "@dipper/core/browser";
import type { SayOf } from "@dipper/wording";
import type { ReactNode } from "react";
import { numbersOf } from "../components/dataset.ts";
import { Sparkline } from "../components/sparkline.tsx";
import { columnLabel, formatCell, formatCount } from "../data/format.ts";
import { DraftCard, Period } from "./draft-card.tsx";
import { MonthTable } from "./month-table.tsx";
import { More } from "../components/more.tsx";
import { useWording } from "../wording/level.tsx";
import { CHAT } from "../wording/chat.ts";

type Member = CubePreviewResult["members"][number];

/** A member's name without its cube's. */
const shortOf = (name: string): string => name.slice(name.indexOf(".") + 1);

/** What a member is called on the card: its title, or its name in a preview saved without one. */
const titleOf = (member: Member): string => member.title ?? shortOf(member.name);

/** Every group that sees something of the cube, or everyone. */
function groupsOf(members: readonly Member[]): string[] {
  const groups = [...new Set(members.flatMap(({ visibleTo }) => visibleTo))];
  return groups.includes("everyone") ? ["everyone"] : groups;
}

/** The groups a member is for, when they are fewer than the cube's. */
function fewerThan(member: Member, all: readonly string[]): string | undefined {
  const { visibleTo } = member;
  const same = all.includes("everyone")
    ? visibleTo.includes("everyone")
    : visibleTo.length === all.length;
  return same ? undefined : `Only ${visibleTo.join(", ")}`;
}

interface MetricsProps {
  readonly preview: CubePreviewResult;
  readonly metrics: readonly Member[];
  readonly all: readonly string[];
}

/**
 * One row per metric: its title, who it is for when that is fewer groups, its last 12 months as a
 * line, and its number for the period. Without numbers, the titles alone.
 */
function Metrics({ preview, metrics, all }: MetricsProps): ReactNode {
  const { total, byMonth, days } = preview;
  const [row] = total?.rows ?? [];
  const trend = byMonth !== null && byMonth.rows.length > 1;
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-label">
        {total === null ? null : (
          <thead className="text-caption text-fg-3">
            <tr>
              <th scope="col" className="pb-1 text-left font-medium">
                Metric
              </th>
              {trend ? (
                <th scope="col" className="pb-1 pl-3 text-left font-medium">
                  Last 12 months
                </th>
              ) : null}
              <th scope="col" className="pb-1 pl-3 text-right font-medium">
                <Period days={days} />
              </th>
            </tr>
          </thead>
        )}
        <tbody>
          {metrics.map((metric) => {
            const column = total?.columns.find((each) => each.name === metric.name);
            const fewer = fewerThan(metric, all);
            return (
              <tr key={metric.name} className="border-t">
                <th scope="row" className="py-2 text-left align-middle font-medium text-foreground">
                  {titleOf(metric)}
                  {fewer === undefined ? null : (
                    <span className="block text-caption font-normal text-fg-3">{fewer}</span>
                  )}
                </th>
                {trend ? (
                  <td className="w-24 py-2 pl-3 align-middle">
                    <Sparkline
                      current={numbersOf(byMonth.rows, metric.name)}
                      previous={[]}
                      className="h-6"
                    />
                  </td>
                ) : null}
                {total === null ? null : (
                  <td className="py-2 pl-3 text-right align-middle text-body font-semibold tabular-nums">
                    {column === undefined || row === undefined
                      ? "–"
                      : formatCell(row[column.name] ?? null, column)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The fields each metric can be split by, by the names people will see. */
function SplitBy({ dimensions, all }: { dimensions: readonly Member[]; all: readonly string[] }) {
  if (dimensions.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-caption text-fg-3">Split by</p>
      <ul className="flex flex-wrap gap-1.5">
        {dimensions.map((dimension) => {
          const fewer = fewerThan(dimension, all);
          return (
            <li
              key={dimension.name}
              title={dimension.name}
              className="max-w-full rounded-chip bg-sunken px-2 py-1 text-caption leading-snug wrap-anywhere text-fg-2"
            >
              {titleOf(dimension)}
              {fewer === undefined ? null : <span className="text-fg-3">{` · ${fewer}`}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The key, and what Cube counted of one dbt doesn't test. */
function keyText({ key, keyCount }: CubePreviewResult, say: SayOf<typeof CHAT>): string {
  if (keyCount === undefined) {
    return key.tested ? say("keyTested", { column: key.column }) : key.column;
  }
  const { rows, keys } = keyCount;
  return rows === keys
    ? `${key.column}, different on each of ${formatCount(rows)} rows`
    : say("keyRepeats", {
        column: key.column,
        rows: formatCount(rows),
        values: formatCount(keys),
      });
}

export function CubePreviewCard({ preview }: { readonly preview: CubePreviewResult }): ReactNode {
  const say = useWording(CHAT);
  const { title, description, mart, table, members, hidden, byMonth, warnings, file } = preview;
  const all = groupsOf(members);
  const metrics = members.filter(({ kind }) => kind === "metric");
  const dimensions = members.filter(({ kind }) => kind === "dimension");
  const repeats = preview.keyCount !== undefined && preview.keyCount.rows !== preview.keyCount.keys;
  return (
    <DraftCard
      kind="cube"
      title={title}
      description={description}
      visibleTo={all}
      warnings={
        repeats ? [say("keyWarning", { text: keyText(preview, say) }), ...warnings] : warnings
      }
      definition={[
        [say("mart"), mart],
        [say("table"), table],
        // A repeating key is a warning above, so here it is just its column.
        [say("key"), repeats ? preview.key.column : keyText(preview, say)],
      ]}
    >
      {hidden === undefined ? null : (
        <p className="text-label text-pretty wrap-anywhere text-fg-2">{hidden}</p>
      )}
      <Metrics preview={preview} metrics={metrics} all={all} />
      <SplitBy dimensions={dimensions} all={all} />
      <div className="flex min-w-0 flex-col gap-1">
        {byMonth === null || byMonth.rows.length === 0 ? null : (
          <More label="Each month">
            <div className="min-w-0 overflow-x-auto">
              <MonthTable
                table={byMonth}
                label={(column) => {
                  if (metrics.length === 0) {
                    return columnLabel(column);
                  }
                  const member = metrics.find((each) => each.name === column.name);
                  return member === undefined ? column.name : titleOf(member);
                }}
              />
            </div>
          </More>
        )}
        <More label={`The file, ${file}`}>
          <pre className="overflow-x-auto rounded-chip bg-sunken px-3 py-2.5 font-mono text-caption leading-snug">
            {preview.definition}
          </pre>
        </More>
      </div>
    </DraftCard>
  );
}
