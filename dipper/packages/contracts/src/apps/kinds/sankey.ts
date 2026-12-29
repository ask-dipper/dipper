import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../../strict.ts";
import { Member, type Column, type QueryResult } from "../../cube/schema.ts";
import type { DatasetResult } from "../result.ts";
import {
  common,
  Name,
  Field,
  Title,
  answerTitle,
  titled,
  format,
  formats,
  labels,
  fieldNamingProblems,
  type Bound,
} from "./parts.ts";
const bindings = <F extends TSchema>(field: F) => ({
  stages: Type.Array(Title, { minItems: 2, maxItems: 6, uniqueItems: true }),
  source_stage: field,
  source: field,
  target_stage: field,
  target: field,
  value: field,
  unit: Title,
});
const schema = Type.Object(
  {
    ...common,
    type: Type.Literal("sankey"),
    dataset: Name,
    ...bindings(Field),
    format,
    formats,
    labels,
  },
  {
    ...strict,
    description:
      "Branching paths from observed transition rows. Use bars for straight funnels. Filter the underlying cohort before counting a whole path.",
  },
);
const answer = Type.Object(
  { type: Type.Literal("sankey"), ...bindings(Member), title: answerTitle },
  strict,
);
export type SankeyComponent = Static<typeof schema>;
const keys = ["source_stage", "source", "target_stage", "target", "value"] as const;
function unreadable(c: SankeyComponent, columns: readonly Column[]): string[] {
  return keys.flatMap((key) => {
    const name = c[key];
    const expected = key === "value" ? "number" : "string";
    return columns.some((col) => col.name === name && col.type === expected)
      ? []
      : [`${name} must be a ${expected} column. Cast it in the dataset.`];
  });
}
function bind(c: SankeyComponent): Bound<Static<typeof answer>> {
  const { stages, source_stage, source, target_stage, target, value, unit, type } = c;
  const fields = keys.map((key) => c[key]);
  return {
    fields,
    shown: () => fields,
    fieldProblems: fieldNamingProblems(c, [value]),
    datasetProblems: () => [],
    derivedProblems: [],
    unreadable: (cols) => unreadable(c, cols),
    answer: { type, stages, source_stage, source, target_stage, target, value, unit, ...titled(c) },
  };
}
export const sankey = {
  schema,
  answer,
  bind,
  types: {
    sankey: {
      smallest: { w: 3, h: 12 },
      hint: "sankey for branching paths with observed adjacent transition counts",
    },
  },
  is: (component: { type: string }): component is SankeyComponent => component.type === "sankey",
};
export interface SankeyLink {
  stage: number;
  source: string;
  target: string;
  value: number;
}
const named = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
function readLink(c: SankeyComponent, row: QueryResult["rows"][number]): SankeyLink | string {
  const a = row[c.source_stage],
    b = row[c.target_stage],
    source = row[c.source],
    target = row[c.target],
    value = row[c.value];
  const stage = typeof a === "string" ? c.stages.indexOf(a) : -1;
  if (stage < 0 || typeof b !== "string" || b !== c.stages[stage + 1]) {
    return "stages must be named consecutive stages in forward order.";
  }
  if (!named(source) || !named(target)) {
    return "both endpoints need a nonblank label.";
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return "the count must be a finite nonnegative number.";
  }
  return { stage, source, target, value };
}
export function prepareSankey(
  c: SankeyComponent,
  result: DatasetResult,
): { links: SankeyLink[] } | { problem: string } {
  if (result.current.truncated) {
    return { problem: "Too many transition rows to draw. Aggregate first." };
  }
  const problem = unreadable(c, result.columns)[0];
  if (problem !== undefined) {
    return { problem };
  }
  const grouped = new Map<string, SankeyLink>();
  for (const [i, row] of result.current.rows.entries()) {
    const link = readLink(c, row);
    if (typeof link === "string") {
      return { problem: `Row ${String(i + 1)}: ${link}` };
    }
    if (link.value === 0) {
      continue;
    }
    const key = JSON.stringify([link.stage, link.source, link.target]);
    link.value += grouped.get(key)?.value ?? 0;
    if (!Number.isFinite(link.value)) {
      return { problem: `Row ${String(i + 1)}: total count exceeds the numeric limit.` };
    }
    grouped.set(key, link);
  }
  return {
    links: [...grouped.values()].sort(
      (a, b) =>
        a.stage - b.stage || a.source.localeCompare(b.source) || a.target.localeCompare(b.target),
    ),
  };
}
