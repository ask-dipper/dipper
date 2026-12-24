// Statistics consume governed queries, never numbers supplied by an AI model.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { Cell, CubeQuery, Member, QueryResult } from "../cube/schema.ts";
import { Compare, DateRangeValue } from "../dates/expression.ts";
import { Event } from "../events/event.ts";

const common = {
  query: CubeQuery,
  includeIncomplete: Type.Optional(
    Type.Boolean({
      description:
        "Include unfinished periods. By default Dipper leaves them out and refuses a summary whose periods it cannot verify.",
    }),
  ),
};
const series = {
  ...common,
  value: Member,
  seasons: Type.Optional(
    Type.Array(Type.Integer({ minimum: 2, maximum: 366 }), {
      maxItems: 2,
      uniqueItems: true,
      description:
        "Season lengths in observations, e.g. [7, 365] for daily data. Omit to detect weekly/yearly patterns.",
    }),
  ),
};
export const SeriesInput = Type.Object(series, strict);
export const CorrelateInput = Type.Object(
  {
    ...common,
    value: Member,
    other: Member,
    lag: Type.Optional(
      Type.Integer({
        minimum: -365,
        maximum: 365,
        description: "Positive means the second series follows the first.",
      }),
    ),
  },
  strict,
);
export const CompareInput = Type.Object(
  {
    ...common,
    value: Member,
    baseline: Type.Optional(CubeQuery),
    dates: Type.Optional(DateRangeValue),
    comparison: Type.Optional(Compare),
    events: Type.Optional(
      Type.Tuple([Type.String(), Type.String()], {
        description: "Current and baseline event IDs, using their inclusive dates.",
      }),
    ),
  },
  strict,
);
const customers = {
  query: CubeQuery,
  key: {
    ...Member,
    description:
      "The hashed key of a cube with one row per customer, such as customers.customer_key. The query's fields all come from that cube.",
  },
  traits: Type.Array(Member, { minItems: 1, maxItems: 20, uniqueItems: true }),
};
export const ClusterInput = Type.Object(customers, strict);
export const DriversInput = Type.Object({ ...customers, group: Member, groupValue: Cell }, strict);

const Evidence = Type.Object(
  {
    label: Type.String(),
    value: Type.Union([Type.Number(), Type.Null()]),
    p_value: Type.Union([Type.Number({ minimum: 0, maximum: 1 }), Type.Null()]),
  },
  strict,
);
export const AnalysisResult = Type.Object(
  {
    label: Type.Literal("Analysis"),
    verdict: Type.String(),
    strength: Evidence,
    confidence: Evidence,
    method: Type.Object(
      {
        name: Type.String(),
        points: Type.Integer({ minimum: 0 }),
        settings: Type.Record(Type.String(), Cell),
        /** What the method assumes. Results saved before methods said so have none. */
        notes: Type.Optional(Type.Array(Type.String())),
      },
      strict,
    ),
    warnings: Type.Array(Type.String()),
    table: QueryResult,
    events: Type.Optional(
      Type.Array(Type.Object({ period: Type.String(), events: Type.Array(Event) }, strict)),
    ),
  },
  strict,
);
export type AnalysisResult = Static<typeof AnalysisResult>;

interface ValueRequest {
  readonly value: string;
  /** What a person calls the value and one period, for the verdict. */
  readonly value_title?: string | undefined;
  readonly unit?: string | undefined;
}

/** The private service contract. Each method receives only the fields it analyzes. */
export type StatisticsRequest = { readonly rows: QueryResult["rows"] } & (
  | (ValueRequest & {
      readonly method: "correlate";
      readonly other: string;
      readonly other_title?: string | undefined;
      readonly lag?: number | undefined;
    })
  | (ValueRequest & {
      readonly method: "trend" | "anomaly";
      readonly seasons?: number[];
      readonly candidate_seasons?: number[];
    })
  | (ValueRequest & {
      readonly method: "compare";
      readonly baseline: QueryResult["rows"];
    })
  | { readonly method: "cluster"; readonly traits: string[] }
  | {
      readonly method: "drivers";
      readonly traits: string[];
      readonly group: string;
      readonly group_value: Static<typeof Cell>;
    }
);
