// A number that a chart or a table is read against (concept/apps.md#numbers-from-data): typed, or a
// cell of one of the app's datasets, named the way a KPI's `compare` names one. Browser code reads
// this too.
import { strict } from "../../strict.ts";
import Type, { type Static, type TNumber, type TUnion } from "typebox";
import { Field, Name } from "./parts.ts";

/** The most rows down a dataset that a cell can be. */
export const LAST_CELL_ROW = 1000;

export const NumberFrom = Type.Object(
  {
    dataset: Type.Optional({
      ...Name,
      description: "The dataset that holds it. Left out, the component's own dataset.",
    }),
    field: { ...Field, description: "The number column it is in, such as goals.target." },
    row: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: LAST_CELL_ROW,
        description: "Its row, counted from 1 in the dataset's order. Left out, row 1.",
      }),
    ),
  },
  {
    ...strict,
    description:
      "Reads the number from data, such as { dataset: goals, field: target }, so it moves when the data or the page's filters do.",
  },
);
export type NumberFrom = Static<typeof NumberFrom>;

/** A number typed in, or read from data. */
export type Level = number | NumberFrom;

/** A setting that takes a number typed in or one read from data. */
export const level = (description: string): TUnion<[TNumber, typeof NumberFrom]> =>
  Type.Union([Type.Number(), NumberFrom], {
    description: `${description} Type a number, or read it from data with { dataset, field, row }.`,
  });

/** Where a level is in its component's file. */
export type LevelPath = readonly (string | number)[];

/**
 * Gives what takes a level's place, or undefined to leave its setting out. `what` names the level
 * for a sentence, such as "the line Target".
 */
export type SwapLevel<N> = (level: Level, what: string, path: LevelPath) => N | undefined;
