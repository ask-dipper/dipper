// #351 tests a deliberately narrow file: one warehouse scalar, one model and one named output.
// Keep the editable definition independent of the engine's materialized cells and resources.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parse, stringify } from "yaml";

const closed = { additionalProperties: false };
const id = Type.String({ pattern: "^[a-z][a-z_]{0,30}$" });
const title = Type.String({ pattern: "^[A-Za-z][A-Za-z0-9 ]{0,30}$" });
const address = "[A-Z][1-9][0-9]{0,4}";
const cell = Type.String({ pattern: `^${address}$` });
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const style = { format: Type.Optional(Type.String()), bold: Type.Optional(Type.Boolean()) };
const Cell = Type.Union([
  Type.Object({ text: Type.String(), ...style }, closed),
  Type.Object({ value: Type.Number(), ...style }, closed),
  Type.Object({ formula: Type.String({ pattern: "^=.+" }), ...style }, closed),
]);
const Warehouse = Type.Object(
  {
    kind: Type.Literal("warehouse"),
    id,
    name: title,
    cell,
    source: Type.Object(
      { measure: Type.String(), date: Type.String(), from: Type.String(), through: Type.String() },
      closed,
    ),
  },
  closed,
);
const Sheet = Type.Object(
  {
    kind: Type.Literal("sheet"),
    id,
    name: title,
    cells: Type.Record(cell, Cell, closed),
  },
  closed,
);
const Definition = Type.Object(
  {
    version: Type.Literal(1),
    revision,
    name: title,
    sheets: Type.Tuple([Warehouse, Sheet]),
    output: Type.Object(
      { id, name: id, sheetId: id, range: Type.String({ pattern: `^${address}:${address}$` }) },
      closed,
    ),
  },
  closed,
);

export type Plan = Static<typeof Definition>;
export type AuthoredCell = Static<typeof Cell>;

function checked(value: unknown): Plan {
  if (!Value.Check(Definition, value)) {
    throw new Error("Invalid workbook definition");
  }
  const [source, sheet] = value.sheets;
  if (
    source.id === sheet.id ||
    source.name.toLowerCase() === sheet.name.toLowerCase() ||
    value.output.sheetId !== sheet.id
  ) {
    throw new Error("Invalid workbook sheet identity");
  }
  return value;
}

export function load(text: string): Plan {
  return checked(parse(text, { maxAliasCount: 0 }));
}
export function save(plan: Plan): string {
  return stringify(checked(plan));
}

const SetNumber = Type.Object(
  {
    kind: Type.Literal("setNumber"),
    expectedRevision: revision,
    sheetId: id,
    cell,
    value: Type.Number(),
  },
  closed,
);

export function edit(current: Plan, input: unknown): Plan {
  if (!Value.Check(SetNumber, input) || !Number.isFinite(input.value)) {
    throw new Error("Invalid numeric edit");
  }
  if (input.expectedRevision !== current.revision) {
    throw new Error("Stale workbook revision");
  }
  const [source, sheet] = current.sheets;
  if (input.sheetId !== sheet.id) {
    throw new Error("Target is not an editable sheet");
  }
  const prior = sheet.cells[input.cell];
  if (!prior || !("value" in prior)) {
    throw new Error("Target is not a numeric assumption");
  }
  const cells = { ...sheet.cells, [input.cell]: { ...prior, value: input.value } };
  return checked({
    ...current,
    revision: current.revision + 1,
    sheets: [source, { ...sheet, cells }],
  });
}
