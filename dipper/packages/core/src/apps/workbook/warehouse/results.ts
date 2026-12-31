import type {
  WarehouseSource,
  WarehousePlacement,
  WarehousePreview,
  WorkbookSheet,
} from "@dipper/contracts";
import { policyNamesOf } from "../../../access/access.ts";
import type { Context } from "../../../command.ts";
import { CommandError, invalidInput } from "../../../errors.ts";
import { needsMainThread } from "../../../main-thread.ts";
import { authorize, rowsFor, workspaceAccess } from "./query.ts";
import { transition } from "./changes.ts";
import { layout, type Table } from "./layout.ts";
import { positions, render, type WarehouseSheet } from "./positions.ts";

type Access = Awaited<ReturnType<typeof authorize>>;
export interface Result {
  readonly table: Table;
  readonly positions: WarehousePlacement;
  readonly stale?: string;
}

// Only a recent result for this exact reader, access, client and source version can be reused.
// Access is revalidated against Cube before every lookup, even within an existing draft.
const results = new Map<string, Result>();
function cacheKey(context: Context, app: string, sheet: WarehouseSheet) {
  const { person, repoDir } = context;
  return JSON.stringify([
    repoDir,
    app,
    sheet.id,
    sheet.source,
    sheet.placement.preview,
    sheet.placement.refreshedAt,
    person.email,
    policyNamesOf(person).toSorted(),
  ]);
}

export function remember(
  context: Context,
  app: string,
  sheet: WarehouseSheet,
  result: Result,
): void {
  const key = cacheKey(context, app, sheet);
  results.delete(key);
  results.set(key, result);
  if (results.size > 32) {
    const oldest = results.keys().next().value;
    if (oldest !== undefined) {
      results.delete(oldest);
    }
  }
}

export async function query(
  context: Context,
  source: WarehouseSource,
  access: Access,
): Promise<Result> {
  const table = layout(source, await rowsFor(context, access));
  return { table, positions: positions(context, source, table) };
}

function dateSummary(access: Access, source: WarehouseSource) {
  const range = access.request.query.timeDimensions?.[0]?.dateRange;
  if (Array.isArray(range)) {
    return range.join(" through ");
  }
  return range ?? (source.dates ? JSON.stringify(source.dates) : "All time");
}

function sourceNotes(access: Access, source: WarehouseSource) {
  const { measures = [], dimensions = [], segments = [], filters = [] } = access.request.query;
  const lines = [`Metrics · ${measures.join(", ")}`];
  if (dimensions.length) {
    lines.push(`Breakdown · ${dimensions.join(", ")}`);
  }
  if (source.dataset.timeDimension) {
    lines.push(`${source.dataset.timeDimension.dimension} · ${dateSummary(access, source)}`);
  }
  if (filters.length || segments.length) {
    lines.push(`Filters · ${[...segments, ...filters.map((f) => JSON.stringify(f))].join(", ")}`);
  }
  return lines;
}

function summary(access: Access, source: WarehouseSource, table: Table) {
  const lines = sourceNotes(access, source);
  const shown = String(table.rows.length);
  const count = table.truncated
    ? `Limited to ${shown} rows. Some results are omitted.`
    : `${shown} ${table.rows.length === 1 ? "row" : "rows"}`;
  lines.push(
    `${source.layout === "monthly" ? "Monthly pivot" : "Flat table"} · ${table.cut ?? count}`,
  );
  return lines.join("\n");
}

export async function previewOf(
  context: Context,
  source: WarehouseSource,
  revision: number,
): Promise<WarehousePreview> {
  const access = await authorize(context, source);
  const result = await query(context, source, access);
  const { table } = result;
  return {
    source,
    preview: result.positions.preview,
    revision,
    summary: summary(access, source, table),
    columns: table.columns.map((c) => c.title),
    sample: table.rows.slice(0, 5).map((r) => r.values),
    rowCount: table.rows.length,
    truncated: table.truncated,
  };
}

export async function attach(
  context: Context,
  app: string,
  tab: Pick<WarehouseSheet, "id" | "name" | "source">,
  preview: string,
): Promise<WarehouseSheet> {
  const { source } = tab;
  const result = await query(context, source, await authorize(context, source));
  if (result.positions.preview !== preview) {
    throw new CommandError(
      "conflict",
      "The result changed. Preview the source again before adding the tab.",
    );
  }
  const sheet: WarehouseSheet = {
    ...tab,
    kind: "warehouse",
    placement: result.positions,
    cells: {},
  };
  remember(context, app, sheet, result);
  return sheet;
}

export function previous(context: Context, app: string, sheet: WarehouseSheet): Result | undefined {
  return results.get(cacheKey(context, app, sheet));
}

export function forget(context: Context, app: string, sheet: WarehouseSheet): void {
  results.delete(cacheKey(context, app, sheet));
}

async function latest(
  context: Context,
  app: string,
  sheet: WarehouseSheet,
  access: Access,
): Promise<Result> {
  const found = previous(context, app, sheet);
  if (found) {
    return found;
  }
  const next = await query(context, sheet.source, access);
  remember(context, app, sheet, next);
  return next;
}

export async function warehouse(
  context: Context,
  app: string,
  sheet: WarehouseSheet,
): Promise<WarehouseSheet> {
  // Refreshes run there, so only its results say whether the last one failed.
  needsMainThread("warehouse results");
  const access = await authorize(context, sheet.source);
  const result = await latest(context, app, sheet, access);
  const cells = render(result.table, result.positions, sheet.placement);
  const changes = transition(sheet.placement, result.positions);
  const stale =
    result.stale ??
    (changes.changed.length ? "The rows or periods changed. Refresh to review them." : undefined);
  const everyone = await workspaceAccess(context, sheet.source, access.request);
  return {
    ...sheet,
    cells,
    status: {
      loadedAt: result.positions.refreshedAt,
      truncated: result.table.truncated,
      ...(result.table.cut === undefined ? {} : { cut: result.table.cut }),
      canSnapshot: everyone !== undefined && stale === undefined && !changes.missing,
      ...(stale === undefined ? {} : { stale }),
      ...(changes.missing
        ? { notice: "Unavailable positions are reserved. References return #N/A." }
        : {}),
    },
  };
}

export async function snapshot(
  context: Context,
  app: string,
  tab: WorkbookSheet | undefined,
): Promise<WorkbookSheet["cells"]> {
  if (tab?.kind !== "warehouse") {
    throw invalidInput("Choose a warehouse tab to copy.");
  }
  const access = await authorize(context, tab.source);
  const shared = await workspaceAccess(context, tab.source, access.request);
  if (!shared) {
    throw new CommandError(
      "restricted",
      "Only data everyone in the workspace can see can become editable cells.",
    );
  }
  const current = await latest(context, app, tab, access);
  const changes = transition(tab.placement, current.positions);
  if (changes.missing || changes.changed.length) {
    throw invalidInput("Refresh this tab and resolve missing values before copying.");
  }
  const copy = await query(context, tab.source, shared);
  if (current.stale !== undefined || current.positions.preview !== copy.positions.preview) {
    throw new CommandError(
      "conflict",
      "This result differs from the workspace data. Refresh the source before copying.",
    );
  }
  return render(copy.table, copy.positions, tab.placement);
}
