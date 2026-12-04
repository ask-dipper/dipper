import Type, { type Static } from "typebox";
import { Day } from "./history.ts";
import { LoadRun } from "./runner.ts";
import { OneRun } from "../dagster/run-reader.ts";

export const TrimPreview = Type.Object({
  run: LoadRun,
  projectCheck: LoadRun,
  warnings: Type.Array(Type.String()),
});

export const TrimStatus = Type.Object({
  run: OneRun,
  rows: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
  cutoff: Type.Optional(Day),
  timeZone: Type.Optional(Type.String()),
  receipt: Type.Optional(Type.String()),
  appliedBy: Type.Optional(Type.String()),
  appliedAt: Type.Optional(Type.String()),
  build: Type.Optional(LoadRun),
});

export type TrimPreview = Static<typeof TrimPreview>;
export type TrimStatus = Static<typeof TrimStatus>;
