import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Cell } from "../cube/schema.ts";
import { DateRangeValue } from "../dates/expression.ts";
import { CubeDataset } from "./dataset.ts";

export const WarehouseSource = Type.Object(
  {
    dataset: CubeDataset,
    dates: Type.Optional(DateRangeValue),
    layout: Type.Enum(["flat", "monthly"], {
      description:
        "Flat puts one metric in each column. Monthly pivots months across columns, one metric per row.",
    }),
  },
  {
    ...strict,
    description:
      "One cube or published view. Set dates here and omit dataset.timeDimension.dateRange. Omit dates for an undated or all-time request. Leave out comparisons and input references.",
  },
);
export type WarehouseSource = Static<typeof WarehouseSource>;

export const PreviewId = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const WarehousePreview = Type.Object(
  {
    source: WarehouseSource,
    preview: PreviewId,
    revision: Type.Integer({ minimum: 1 }),
    summary: Type.String(),
    columns: Type.Array(Type.String()),
    sample: Type.Array(Type.Array(Cell)),
    rowCount: Type.Integer({ minimum: 0 }),
    truncated: Type.Boolean(),
  },
  strict,
);
export type WarehousePreview = Static<typeof WarehousePreview>;

// Stable, opaque positions, including ones a later result no longer fills. Values live only
// in an authorized reader's view.
const Keys = Type.Array(PreviewId, { uniqueItems: true });
export const WarehousePlacement = Type.Object(
  {
    rows: Keys,
    columns: Keys,
    preview: PreviewId,
    refreshedAt: Type.String(),
    absentRows: Type.Optional(Keys),
    absentColumns: Type.Optional(Keys),
    // Offsets of missing metric values in the row-major data rectangle (without the header).
    gaps: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }), { uniqueItems: true })),
  },
  strict,
);
export type WarehousePlacement = Static<typeof WarehousePlacement>;

export const WarehouseStatus = Type.Object(
  {
    loadedAt: Type.String(),
    truncated: Type.Boolean(),
    cut: Type.Optional(
      Type.String({ description: "How many rows didn't fit the tab, when some were left out." }),
    ),
    canSnapshot: Type.Boolean(),
    stale: Type.Optional(Type.String()),
    notice: Type.Optional(Type.String()),
  },
  strict,
);

const Report = {
  revision: Type.Integer({ minimum: 1 }),
  message: Type.String(),
  affected: Type.Array(Type.String()),
};
export const WarehouseRefresh = Type.Union([
  Type.Object({ ...Report, status: Type.Enum(["stale", "blocked", "refreshed"]) }, strict),
  Type.Object({ ...Report, status: Type.Literal("review"), confirm: PreviewId }, strict),
]);
export type WarehouseRefresh = Static<typeof WarehouseRefresh>;
