// Dataset selections and checked results shared by web pages and apps embedded in chat.
import {
  DatasetResult,
  type DatasetSlice,
  HomeMetricResult,
  QueryResult,
} from "@dipper/core/browser";
import { Compile } from "typebox/schema";
import { ApiError, parsed, UNREADABLE } from "./response.ts";

export type Inputs = Readonly<Record<string, unknown>>;

export interface DatasetSelection {
  readonly sparkline?: boolean;
  readonly splitBy?: string;
  readonly slice?: readonly DatasetSlice[];
}

interface DatasetInput extends DatasetSelection {
  readonly app: string;
  readonly dataset: string;
  readonly inputs: Inputs;
}

/** Only selection fields cross both transports. A draft is specific to the web app. */
export function datasetInput(
  app: string,
  dataset: string,
  inputs: Inputs,
  { sparkline, splitBy, slice }: DatasetSelection = {},
): DatasetInput {
  return {
    app,
    dataset,
    inputs,
    ...(sparkline === true ? { sparkline } : {}),
    ...(splitBy === undefined ? {} : { splitBy }),
    ...(slice === undefined ? {} : { slice }),
  };
}

/** The time the data is complete through. Null means unknown, absence means it wasn't reported. */
interface AsOf {
  readonly asOf?: string | null;
}

interface Reply extends AsOf {
  readonly result: unknown;
}

export type DatasetAnswer = DatasetResult & AsOf;
export type QueryAnswer = QueryResult & AsOf;
export type HomeMetricAnswer = HomeMetricResult & AsOf;

function withTime<T extends object>(value: T, asOf: AsOf["asOf"]): T & AsOf {
  return asOf === undefined ? value : { ...value, asOf };
}

// Check up to 10,000 rows per period without walking the schema for every cell.
// TypeBox interprets the schema when a host disallows code generation.
const datasetResponse = Compile(DatasetResult);

export function datasetAnswer({ result, asOf }: Reply): DatasetAnswer {
  if (!datasetResponse.Check(result)) {
    throw new ApiError(UNREADABLE);
  }
  return withTime(result, asOf);
}

export function queryAnswer({ result, asOf }: Reply): QueryAnswer {
  return withTime(parsed(QueryResult, result), asOf);
}

export function homeMetricAnswer({ result, asOf }: Reply): HomeMetricAnswer {
  return withTime(parsed(HomeMetricResult, result), asOf);
}
