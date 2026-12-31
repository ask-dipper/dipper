// Turns measurements into tables: node scripts/memory/report.ts <folder>...
// Each folder is one measurement. A number is the repeats' median, with the smallest and largest
// after it, in MB of a million bytes of memory that only an exit gives back.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";

const MB = 1_000_000;
const HOUR_MS = 3_600_000;
const TOTAL = "everything";

const SampleLine = Type.Object({
  t: Type.Number(),
  rows: Type.Array(Type.Object({ name: Type.String(), held: Type.Number(), file: Type.Number() })),
});
const PhaseLine = Type.Object({
  scenario: Type.String(),
  phase: Type.String(),
  start: Type.Number(),
  end: Type.Number(),
});

/** What each kind of process and container held at one moment, in MB, and their total. */
export interface Moment {
  readonly t: number;
  readonly held: ReadonlyMap<string, number>;
  readonly file: number;
}
export type Phase = Static<typeof PhaseLine>;
export interface Measurement {
  readonly moments: readonly Moment[];
  readonly phases: readonly Phase[];
}

const linesOf = <S extends TSchema>(path: string, schema: S): Static<S>[] =>
  readFileSync(path, "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => Value.Parse(schema, JSON.parse(line)));

export function momentOf({ t, rows }: Static<typeof SampleLine>): Moment {
  const held = new Map([[TOTAL, 0]]);
  for (const { name, held: bytes } of rows) {
    for (const each of [name, TOTAL]) {
      held.set(each, (held.get(each) ?? 0) + bytes / MB);
    }
  }
  return { t, held, file: rows.reduce((sum, row) => sum + row.file / MB, 0) };
}

const readMeasurement = (folder: string): Measurement => ({
  moments: linesOf(join(folder, "samples.jsonl"), SampleLine).map(momentOf),
  phases: linesOf(join(folder, "phases.jsonl"), PhaseLine),
});

const mean = (numbers: readonly number[]): number =>
  numbers.reduce((sum, each) => sum + each, 0) / Math.max(1, numbers.length);

export function spread(numbers: readonly number[]): string {
  const sorted = numbers.map(Math.round).toSorted((a, b) => a - b);
  const [least, most] = [sorted[0], sorted.at(-1)];
  if (least === undefined || most === undefined) {
    return "-";
  }
  const middle = String(sorted[Math.floor(sorted.length / 2)]);
  return least === most ? middle : `${middle} (${String(least)}-${String(most)})`;
}

const within = ({ moments }: Measurement, { start, end }: Phase): Moment[] =>
  moments.filter(({ t }) => t >= start && t <= end + 1000);

/** The slope of a straight line through the later half of the samples, in MB an hour. */
export function growthOf(moments: readonly Moment[], name: string): number {
  const later = moments.slice(Math.floor(moments.length / 2));
  const points = later.map(({ t, held }) => ({ t: t / HOUR_MS, mb: held.get(name) ?? 0 }));
  const [t0, mb0] = [mean(points.map(({ t }) => t)), mean(points.map(({ mb }) => mb))];
  const over = points.reduce((sum, { t, mb }) => sum + (t - t0) * (mb - mb0), 0);
  const under = points.reduce((sum, { t }) => sum + (t - t0) ** 2, 0);
  return under === 0 ? 0 : over / under;
}

const table = (title: string, header: readonly string[], rows: readonly string[][]): string =>
  [
    `### ${title}\n`,
    `| ${header.join(" | ")} |`,
    `| --- |${" ---: |".repeat(header.length - 1)}`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
    "",
  ].join("\n");

function phasesOf(measured: readonly Measurement[], scenario: string, name: string): Moment[][] {
  return measured.flatMap((each) =>
    each.phases
      .filter((phase) => phase.scenario === scenario && phase.phase === name)
      .map((phase) => within(each, phase)),
  );
}

const typical = (runs: readonly Moment[][], name = TOTAL): number[] =>
  runs.map((moments) => mean(moments.map(({ held }) => held.get(name) ?? 0)));
const most = (runs: readonly Moment[][], name = TOTAL): number[] =>
  runs.map((moments) => Math.max(0, ...moments.map(({ held }) => held.get(name) ?? 0)));

const namesIn = (runs: readonly Moment[][]): string[] => [
  ...new Set(runs.flat().flatMap(({ held }) => [...held.keys()])),
];

/** What held the most at each part's own highest, so a new process shows up here by itself. */
function largest(runs: readonly Moment[][]): string {
  return namesIn(runs)
    .filter((name) => name !== TOTAL)
    .map((name) => ({ name, mb: Math.max(...most(runs, name)) }))
    .filter(({ mb }) => mb >= 50)
    .toSorted((a, b) => b.mb - a.mb)
    .map(({ name, mb }) => `${name} ${String(Math.round(mb))}`)
    .join(", ");
}

export function report(measured: readonly Measurement[]): string {
  const scenarios = [...new Set(measured.flatMap(({ phases }) => phases.map((p) => p.scenario)))];
  const rows = scenarios.map((scenario) => {
    const [idle, work, after] = ["idle", "work", "after_load"].map((name) =>
      phasesOf(measured, scenario, name),
    );
    return [
      scenario,
      spread(typical(idle ?? [])),
      spread(most(work ?? [])),
      spread(typical(after ?? [])),
      spread((after ?? []).map((moments) => mean(moments.map(({ file }) => file)))),
      largest(work ?? []),
    ];
  });
  const header = ["scenario", "idle", "peak", "after_load", "file cache after"];
  const tables = [table("Everything together", [...header, "each part at its most"], rows)];
  const growth = phasesOf(measured, "growth", "work");
  if (growth.length > 0) {
    const parts = namesIn(growth).map((name) => [
      name,
      spread(growth.map((moments) => growthOf(moments, name))),
      spread(most(growth, name)),
    ]);
    tables.push(
      table("Growth over the later half of the time", ["part", "MB an hour", "peak"], parts),
    );
  }
  return `${String(measured.length)} measurements. Memory in MB.\n\n${tables.join("\n")}`;
}

if (import.meta.main) {
  console.log(report(process.argv.slice(2).map(readMeasurement)));
}
