import {
  addressOf,
  addresses,
  position,
  rectangle,
  troubleWith,
  type App,
  type NamedRange,
  type Workbook,
  type WorkbookCell,
  type WorkbookSheet,
} from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { listAppIds, openApp, readApp } from "../files.ts";
import { canSee } from "../permissions.ts";
import { warehouse } from "./warehouse/results.ts";
import { valueAt } from "./calculate.ts";
import { evaluate, type Evaluated, type Links } from "./dependencies.ts";

type Linked = Extract<WorkbookSheet, { kind: "output" }>;

function references(book: Workbook | undefined, id: string) {
  return (
    book?.sheets.flatMap((sheet) =>
      sheet.kind === "output" && sheet.source.app === id ? [sheet.source.id] : [],
    ) ?? []
  );
}

function addLinks(links: Map<string, string[]>, keys: string[], title: string) {
  for (const key of new Set(keys)) {
    const seen = links.get(key) ?? [];
    seen.push(title);
    links.set(key, seen);
  }
}

/** Hidden consumers still protect the output. Their titles and unpublished links stay private. */
export async function consumers(context: Context, id: string): Promise<Links> {
  const links = new Map<string, string[]>();
  const ids = await listAppIds(context.repoDir);
  const others = await Promise.all(
    ids
      .filter((x) => x !== id)
      .map(async (name) => readApp(context.repoDir, name, context.weekStart)),
  );
  const published = new Map<string, string[]>();
  for (const item of others) {
    if (item?.ok !== true) {
      continue;
    }
    const { app } = item;
    published.set(app.id, references(app.workbook, id));
    addLinks(
      links,
      references(app.workbook, id),
      canSee(app, context.person) ? app.title : "Restricted app",
    );
  }
  await addPending(context, id, published, links);
  return links;
}

async function addPending(
  context: Context,
  id: string,
  published: Map<string, string[]>,
  links: Map<string, string[]>,
) {
  const drafts = await context.drafts?.list();
  for (const draft of drafts ?? []) {
    const extra = references(draft.workbook?.current.book, id);
    const saved = references(draft.workbook?.saved?.book, id);
    const known = published.get(draft.app) ?? [];
    addLinks(
      links,
      [...extra, ...saved].filter((x) => !known.includes(x)),
      "Dependent app",
    );
  }
}

function literal(value: string | boolean | number | null): WorkbookCell | undefined {
  if (value === null) {
    return undefined;
  }
  return typeof value === "string" ? { text: value } : { value };
}

function readRange({ book, result }: Evaluated, named: NamedRange) {
  const sheet = book.sheets.find((item) => item.id === named.sheetId);
  const box = rectangle(named.range);
  if (!sheet || !box || result.errors.length > 0) {
    throw new CommandError(
      "invalid_input",
      "Check the formulas and named range in the linked spreadsheet.",
    );
  }
  const cells: Record<string, WorkbookCell> = {};
  for (const address of addresses(named.range, 5000)) {
    const { row, column } = position(address);
    const cell = literal(valueAt(result, sheet, address));
    if (cell) {
      const format = sheet.cells[address]?.format;
      cells[addressOf(row - box.start.row, column - box.start.column)] =
        format === undefined ? cell : { ...cell, format };
    }
  }
  return cells;
}

async function sourceBook(context: Context, id: string): Promise<App> {
  try {
    return await openApp(context, id);
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    throw new CommandError(
      "forbidden",
      "This spreadsheet depends on a source you can’t open. Ask its owner for access.",
    );
  }
}

export function warningsFor(book: Workbook): string[] {
  return book.sheets.flatMap((sheet) =>
    troubleWith(sheet).map((message) => `${sheet.name} · ${message}`),
  );
}

const STALE = "A linked source is stale. Showing the last successful values.";
const CUT = "A linked source has no room for some of its rows, so these values may miss them.";

/** What a link to this workbook's values says, naming none of the source's tabs. */
function linkTrouble({ sheets }: Workbook): string | undefined {
  const troubles = sheets.flatMap((sheet) => {
    const [first] = troubleWith(sheet);
    if (first === undefined || sheet.kind !== "warehouse") {
      return first ?? [];
    }
    return first === sheet.status?.stale ? STALE : CUT;
  });
  return troubles.includes(STALE) ? STALE : troubles[0];
}

async function linked(context: Context, sheet: Linked, visited: string[]): Promise<WorkbookSheet> {
  const { source } = sheet;
  if (visited.includes(source.app) || visited.length >= 10) {
    throw new CommandError(
      "invalid_input",
      "Check for a circular or overly deep link between spreadsheets.",
    );
  }
  const { workbook, title } = await sourceBook(context, source.app);
  const named = workbook?.ranges?.find((range) => range.id === source.id);
  if (!workbook || !named) {
    throw new CommandError(
      "invalid_input",
      "Choose a published named range from the source spreadsheet.",
    );
  }
  const resolved = await materialize(context, source.app, workbook, visited);
  const trouble = linkTrouble(resolved);
  return {
    ...sheet,
    ...(trouble === undefined ? {} : { stale: trouble }),
    label: `${title} · ${named.name}`,
    cells: readRange(await evaluate(context, resolved), named),
  };
}

/** Build a per-reader copy. Only the source app and stable range ID go into the repo or draft. */
export async function materialize(
  context: Context,
  id: string,
  book: Workbook,
  visited: string[] = [],
): Promise<Workbook> {
  if (book.sheets.every((sheet) => sheet.kind === "sheet")) {
    return book;
  }
  const sheets: WorkbookSheet[] = [];
  for (const sheet of book.sheets) {
    if (sheet.kind === "warehouse") {
      sheets.push(await warehouse(context, id, sheet));
    } else {
      sheets.push(sheet.kind === "output" ? await linked(context, sheet, [...visited, id]) : sheet);
    }
  }
  return { ...book, sheets };
}
