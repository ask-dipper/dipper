// A table (concept/apps.md#components): its dataset's rows, in the columns it names or all of them.
import { strict } from "../../strict.ts";
import Type, { type Static, type TSchema } from "typebox";
import { Member } from "../../cube/schema.ts";
import {
  answerTitle,
  columnOf,
  common,
  Field,
  fieldFormatProblems,
  format,
  formats,
  Name,
  titled,
  unshownProblems,
  type Bound,
  type DataKindFacts,
} from "./parts.ts";
import { Cells, cellsFields, cellsProblems } from "./cells.ts";
import { Labels } from "./labels.ts";
import { Highlight, highlightCells, highlightFields } from "./highlight.ts";
import { cubeTotalsProblems, derivedTotalsProblems, Totals, totalledFields } from "./totals.ts";

const TYPE = "table";

/** The columns a table shows, of an app's fields or of an answer's members. */
const columnsOf = <F extends TSchema>(field: F) =>
  Type.Optional(Type.Array(field, { minItems: 1 }));

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    dataset: Name,
    columns: columnsOf(Field),
    format,
    formats,
    labels: Type.Optional(Labels),
    totals: Type.Optional(Totals),
    cells: Type.Optional(Cells),
    highlight: Type.Optional(Highlight),
  },
  strict,
);
type Table = Static<typeof schema>;

const answer = Type.Object(
  { type: Type.Literal(TYPE), columns: columnsOf(Member), title: answerTitle },
  strict,
);

/** A table needs room for its rows. */
const types: Readonly<Record<Table["type"], DataKindFacts>> = {
  table: { smallest: { w: 3, h: 12 }, hint: "table for several columns or many rows" },
};

/**
 * Every column the table names: those it shows, those its labels, totals, and cells are set for,
 * and those its links and its highlight read.
 */
function named(component: Table): string[] {
  const { columns = [], totals, cells = {}, highlight, labels = {} } = component;
  return [
    ...new Set([
      ...columns,
      ...totalledFields(totals),
      ...Object.keys(cells),
      ...Object.keys(labels),
      ...cellsFields(cells),
      ...highlightFields(highlight),
    ]),
  ];
}

/** What the table sets for columns it doesn't show. One that names no columns shows all. */
function unshown(component: Table): string[] {
  const { id, columns } = component;
  return [
    ...fieldFormatProblems(component, columns),
    ...unshownProblems(id, "totals", totalledFields(component.totals), columns),
    ...cellsProblems(component),
    ...unshownProblems(id, "highlights the cell", highlightCells(component.highlight), columns),
    ...unshownProblems(id, "labels", Object.keys(component.labels ?? {}), columns),
  ];
}

function bind(component: Table): Bound<Static<typeof answer>> {
  const { columns } = component;
  const fields = columns ?? [];
  return {
    fields: named(component),
    fieldProblems: unshown(component),
    datasetProblems: (dataset) => cubeTotalsProblems(component, dataset),
    derivedProblems: derivedTotalsProblems(component),
    // A time dimension comes back under its bucket, as a chart's x does.
    shown: (returned) =>
      fields.length === 0
        ? returned.map(({ name }) => name)
        : fields.map((field) => columnOf(returned, field)),
    answer: { type: TYPE, ...(columns === undefined ? {} : { columns }), ...titled(component) },
  };
}

export const table = {
  schema,
  answer,
  types,
  is: (component: { readonly type: string }): component is Table =>
    component.type === TYPE && !("placeholder" in component),
  bind,
};
