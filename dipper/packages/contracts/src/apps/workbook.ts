// The client owns the authored cells. Engine snapshots also contain calculation results,
// permission resources and selection state, none of which belong in an app file.
import Type, { type Static } from "typebox";
import { WarehouseSource, WarehousePlacement, WarehouseStatus, PreviewId } from "./warehouse.ts";
import { AppId } from "./id.ts";
import { strict } from "../strict.ts";

export const SHEET_ROWS = 1000;
export const SHEET_COLUMNS = 52;
export const MAX_SHEETS = 20;
export const MAX_WORKBOOK_CELLS = 5000;
export const MAX_WORKBOOK_BYTES = 500_000;
export const SheetName = Type.String({
  minLength: 1,
  maxLength: 31,
  pattern: "^(?![\\s'])(?!.*[\\s']$)[^\\[\\]:*?/\\\\\\x00-\\x1f]+$",
  description: "A unique tab name, ignoring case. For example, Forecast.",
});
export const SheetId = Type.String({
  pattern: "^(?!constructor$|prototype$)[a-z][a-z0-9_-]{0,47}$",
  description: "Stable sheet ID, such as forecast. Formulas use the sheet name.",
});
const cellPattern = "A?[A-Z]([1-9][0-9]{0,2}|1000)";
export const WorkbookRange = Type.String({
  pattern: `^${cellPattern}(:${cellPattern})?$`,
  description: "One A1 address or a rectangle, such as B2:D2, within A1:AZ1000.",
});
const Address = Type.String({
  pattern: `^${cellPattern}$`,
  description: "A1 address from A1 through AZ1000.",
});
const Color = Type.Optional(Type.String({ pattern: "^#[0-9a-fA-F]{6}$" }));
const Pixels = Type.Number({ minimum: 1, maximum: 10000 });
const Sizes = Type.Object(
  {
    columns: Type.Record(Type.String({ pattern: "^A?[A-Z]$" }), Pixels, strict),
    rows: Type.Record(Type.String({ pattern: "^([1-9][0-9]{0,2}|1000)$" }), Pixels, strict),
  },
  {
    ...strict,
    description: "Manual sizes in pixels by column letter and row number. Omit default sizes.",
  },
);

export const WorkbookCell = Type.Object(
  {
    value: Type.Optional(Type.Union([Type.Number(), Type.Boolean()])),
    text: Type.Optional(Type.String({ maxLength: 8192 })),
    formula: Type.Optional(Type.String({ pattern: "^=", minLength: 2, maxLength: 4096 })),
    format: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    size: Type.Optional(Type.Number({ minimum: 1, maximum: 100 })),
    bold: Type.Optional(Type.Boolean()),
    italic: Type.Optional(Type.Boolean()),
    underline: Type.Optional(Type.Boolean()),
    strike: Type.Optional(Type.Boolean()),
    align: Type.Optional(Type.Enum(["left", "center", "right"])),
    vertical: Type.Optional(Type.Enum(["top", "middle", "bottom"])),
    wrap: Type.Optional(Type.Enum(["wrap", "clip", "overflow"])),
    color: Color,
    fill: Color,
  },
  {
    ...strict,
    minProperties: 1,
    description:
      "One of value, literal text or formula, plus any formatting. A blank cell may have just formatting.",
  },
);
export type WorkbookCell = Static<typeof WorkbookCell>;

const OutputSource = Type.Object({ app: AppId, id: SheetId }, strict);
const CommonSheet = {
  id: SheetId,
  name: SheetName,
  sizes: Type.Optional(Sizes),
  cells: Type.Record(Address, WorkbookCell, { ...strict, maxProperties: MAX_WORKBOOK_CELLS }),
};
const Sheet = Type.Union([
  Type.Object(
    {
      ...CommonSheet,
      kind: Type.Literal("sheet"),
      locked: Type.Optional(
        Type.Boolean({
          description: "Prevent accidental edits. Any editor can unlock this sheet.",
        }),
      ),
    },
    strict,
  ),
  Type.Object(
    {
      ...CommonSheet,
      kind: Type.Literal("warehouse"),
      source: WarehouseSource,
      placement: WarehousePlacement,
      status: Type.Optional(WarehouseStatus),
    },
    strict,
  ),
  Type.Object(
    {
      ...CommonSheet,
      kind: Type.Literal("output"),
      source: OutputSource,
      label: Type.Optional(Type.String()),
      stale: Type.Optional(Type.String()),
    },
    strict,
  ),
]);
export type WorkbookSheet = Static<typeof Sheet>;

/** What a tab says is wrong with its values: they are out of date, or rows didn't fit. */
export function troubleWith(sheet: WorkbookSheet): string[] {
  const said =
    sheet.kind === "warehouse"
      ? [sheet.status?.stale, sheet.status?.cut]
      : sheet.kind === "output"
        ? [sheet.stale]
        : [];
  return said.filter((message) => message !== undefined);
}

const RangeFields = {
  id: SheetId,
  sheetId: SheetId,
  name: Type.String({
    pattern: "^[A-Za-z_][A-Za-z_0-9]{0,63}$",
    description: "Workbook-wide formula name, for example quarter_total. Cannot be a cell address.",
  }),
  range: WorkbookRange,
  protected: Type.Boolean({
    description: "Review changes to this range and its inputs before publishing.",
  }),
};
const NamedRange = Type.Object(RangeFields, strict);
export type NamedRange = Static<typeof NamedRange>;
export const OutputInfo = Type.Object(
  { ...RangeFields, consumers: Type.Array(Type.String()) },
  strict,
);
export type OutputInfo = Static<typeof OutputInfo>;

const Revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const Workbook = Type.Object(
  {
    version: Type.Literal(1),
    revision: Revision,
    ranges: Type.Optional(Type.Array(NamedRange, { maxItems: 100 })),
    sheets: Type.Array(Sheet, { minItems: 1, maxItems: MAX_SHEETS }),
  },
  strict,
);
export type Workbook = Static<typeof Workbook>;

const LineNumber = Type.Integer({ minimum: 1, maximum: SHEET_ROWS });
const Lines = {
  sheetId: SheetId,
  axis: Type.Enum(["row", "column"]),
  start: Type.Integer({
    minimum: 1,
    maximum: SHEET_ROWS,
    description: "First row or column, counting from 1. A is 1, B is 2 and AZ is 52.",
  }),
  count: LineNumber,
};
export const WorkbookOp = Type.Union([
  Type.Object(
    {
      op: Type.Literal("addWarehouse"),
      sheetId: SheetId,
      name: SheetName,
      source: WarehouseSource,
      preview: PreviewId,
    },
    {
      ...strict,
      description:
        "Add a read-only tab with the exact source and preview ID returned by app.workbook.preview.",
    },
  ),
  Type.Object(
    {
      op: Type.Literal("snapshot"),
      sheetId: SheetId,
      id: SheetId,
      name: SheetName,
    },
    {
      ...strict,
      description:
        "Copy a warehouse tab to a new editable sheet with its own id and name, only for results everyone can read.",
    },
  ),
  Type.Object(
    { op: Type.Literal("defineRange"), ...RangeFields },
    {
      ...strict,
      description:
        "Name or move a range. Reuse the stable ID to change its position or protection.",
    },
  ),
  Type.Object({ op: Type.Literal("removeRange"), sheetId: SheetId, id: SheetId }, strict),
  Type.Object(
    { op: Type.Literal("addOutput"), sheetId: SheetId, name: SheetName, source: OutputSource },
    {
      ...strict,
      description:
        "Read another spreadsheet's published named range in a new tab. Source access is required every time.",
    },
  ),
  Type.Object({ op: Type.Literal("addSheet"), sheetId: SheetId, name: SheetName }, strict),
  Type.Object(
    {
      op: Type.Literal("importCsv"),
      sheetId: SheetId,
      name: SheetName,
      csv: Type.String({
        minLength: 1,
        maxLength: MAX_WORKBOOK_BYTES,
        description:
          "The CSV's text, header row first: up to 52 columns, 1,000 rows and 500 KB. From a terminal, --input-file sends a long one.",
      }),
    },
    {
      ...strict,
      description:
        "Add an editable tab with a CSV's rows. Each column of numbers, percentages or true and false becomes that type. IDs, dates and text that looks like a formula stay as written. The copy never refreshes.",
    },
  ),
  Type.Object(
    { op: Type.Literal("renameSheet"), sheetId: SheetId, name: SheetName },
    { ...strict, description: "Rename a tab and update its formula references." },
  ),
  Type.Object(
    {
      op: Type.Literal("moveSheet"),
      sheetId: SheetId,
      position: Type.Integer({ minimum: 1, maximum: MAX_SHEETS }),
    },
    { ...strict, description: "Move a tab to its new position, counting from 1." },
  ),
  Type.Object(
    { op: Type.Literal("duplicateSheet"), sheetId: SheetId, id: SheetId, name: SheetName },
    {
      ...strict,
      description:
        "Copy an ordinary sheet's cells, formulas and sizes to a new editable sheet beside it. Workbook names stay with the original.",
    },
  ),
  Type.Object(
    { op: Type.Literal("lockSheet"), sheetId: SheetId, locked: Type.Boolean() },
    {
      ...strict,
      description: "Prevent accidental edits on an ordinary sheet or let editors change it again.",
    },
  ),
  Type.Object(
    { op: Type.Literal("deleteSheet"), sheetId: SheetId, name: SheetName },
    {
      ...strict,
      description:
        "Delete this tab and all its cells. Confirm its current name and the person's intent first.",
    },
  ),
  Type.Object(
    { op: Type.Literal("insertLines"), ...Lines },
    { ...strict, description: "Insert empty rows or columns before start." },
  ),
  Type.Object(
    { op: Type.Literal("deleteLines"), ...Lines },
    {
      ...strict,
      description: "Delete entire rows or columns and close the gap. Confirm which lines first.",
    },
  ),
  Type.Object(
    { op: Type.Literal("moveLines"), ...Lines, to: LineNumber },
    {
      ...strict,
      description:
        "Move rows or columns together. Give their new first position after moving, counting from 1.",
    },
  ),
  Type.Object(
    { op: Type.Literal("setSizes"), sheetId: SheetId, sizes: Type.Union([Sizes, Type.Null()]) },
    {
      ...strict,
      description:
        "Replace a sheet’s manual row heights and column widths, or reset both with null.",
    },
  ),
  Type.Object(
    { op: Type.Literal("removeSheet"), sheetId: SheetId },
    {
      ...strict,
      description: "Undo an addition. Only the last sheet, while empty, can be removed.",
    },
  ),
  Type.Object(
    {
      op: Type.Literal("setCells"),
      sheetId: SheetId,
      cells: Type.Record(Address, Type.Union([WorkbookCell, Type.Null()]), {
        ...strict,
        minProperties: 1,
        maxProperties: MAX_WORKBOOK_CELLS,
        description:
          "Replaces each named cell, including formatting. Use null to clear a cell. All other cells are unchanged.",
      }),
    },
    strict,
  ),
]);
export type WorkbookOp = Static<typeof WorkbookOp>;

export const WorkbookOps = Type.Array(WorkbookOp, { minItems: 1, maxItems: 100 });
export const WorkbookCreated = Type.Object(
  {
    app: Type.String(),
    title: Type.String(),
    revision: Revision,
    sheetId: SheetId,
    path: Type.String(),
  },
  strict,
);
export const WorkbookSelection = Type.Object(
  {
    sheetId: SheetId,
    name: SheetName,
    range: WorkbookRange,
    revision: Revision,
    pending: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type WorkbookSelection = Static<typeof WorkbookSelection>;

const Result = Type.Union([Type.Number(), Type.String(), Type.Boolean(), Type.Null()]);
export const WorkbookReading = Type.Object(
  {
    warnings: Type.Optional(Type.Array(Type.String())),
    revision: Revision,
    name: SheetName,
    range: WorkbookRange,
    sheetId: SheetId,
    cells: Type.Array(
      Type.Object({ address: Address, cell: Type.Optional(WorkbookCell), result: Result }, strict),
    ),
  },
  strict,
);
const Difference = Type.Object(
  {
    sheet: SheetName,
    address: Address,
    before: Result,
    after: Result,
    shownBefore: Type.Optional(Type.String()),
    shownAfter: Type.Optional(Type.String()),
    formula: Type.Optional(Type.String()),
    previousFormula: Type.Optional(Type.String()),
  },
  strict,
);
export const WorkbookReview = Type.Object(
  {
    total: Type.Integer({ minimum: 0 }),
    changes: Type.Array(Difference),
    outputs: Type.Array(OutputInfo),
  },
  strict,
);
export type WorkbookReview = Static<typeof WorkbookReview>;
const WorkbookImpact = Type.Object(
  {
    total: Type.Integer({ minimum: 0 }),
    changes: Type.Array(Difference),
  },
  strict,
);
export type WorkbookImpact = Static<typeof WorkbookImpact>;
export const WorkbookSaved = Type.Object(
  {
    revision: Revision,
    undo: WorkbookOps,
    impact: Type.Optional(WorkbookImpact),
    draft: Type.Optional(
      Type.Object({ version: Type.Integer(), outputs: Type.Array(Type.String()) }, strict),
    ),
  },
  strict,
);
export type WorkbookSaved = Static<typeof WorkbookSaved>;
