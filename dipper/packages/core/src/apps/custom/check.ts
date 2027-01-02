// Static validation, capability diff, additive migration check, and safety scan for custom apps
// (concept/custom-apps.md). Runs without starting an iframe or Docker container.
import {
  CustomFilePath,
  CustomSavedPath,
  CustomTableSchema,
  MAX_CUSTOM_FILES,
  MAX_CUSTOM_FILE_BYTES,
  MAX_CUSTOM_TOTAL_BYTES,
  checkTableMigrations,
  diffCapabilities,
  type App,
  type CustomCapabilities,
  type CustomCheckItem,
  type CustomFileStatus,
  type CustomReview,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { describeErrors } from "../../schema/describe.ts";
import { listed } from "../../listed.ts";
import { interactionProblems } from "./interaction.ts";
import { sourceProblems } from "./source.ts";

const RESERVED_COLUMNS = new Set(["created_at", "updated_at", "updated_by"]);

function hasNonCustomFields(app: App): boolean {
  return !Array.isArray(app.layout) || app.layout.length !== 0 || app.workbook !== undefined;
}

/** Checks the custom block of app.yaml itself (called by checkApp). */
export function customAppProblems(app: App): string[] {
  if (app.custom === undefined) {
    return [];
  }
  const problems = hasNonCustomFields(app)
    ? ["A custom app needs an empty layout and no workbook field."]
    : [];
  const datasets = app.datasets ?? {};
  for (const name of app.custom.capabilities.datasets ?? []) {
    if (!Object.hasOwn(datasets, name)) {
      problems.push(`Custom app capability dataset ${name} isn't declared in datasets.`);
    }
  }
  return problems;
}

function tableNameFromPath(path: string): string | undefined {
  const match = /^tables\/([a-z][a-z0-9_]{0,63})\.yaml$/.exec(path);
  return match?.[1];
}

function functionNameFromPath(path: string): string | undefined {
  const match = /^functions\/([a-z][a-z0-9_]{0,63})\.py$/.exec(path);
  return match?.[1];
}

/** Parses and validates one tables/<name>.yaml file. */
function parseTableFile(
  path: string,
  content: string,
): { readonly table?: CustomTableSchema; readonly problems: readonly string[] } {
  const expected = tableNameFromPath(path);
  const doc = parseDocument(content);
  if (doc.errors.length > 0) {
    return { problems: doc.errors.map((error) => `${path}: ${error.message}`) };
  }
  let value: unknown;
  try {
    value = doc.toJS();
  } catch (error) {
    // An alias with no anchor, or too many of them.
    if (!(error instanceof ReferenceError)) {
      throw error;
    }
    return { problems: [`${path}: ${error.message}`] };
  }
  if (!Value.Check(CustomTableSchema, value)) {
    return { problems: [`${path}: ${describeErrors(CustomTableSchema, value)}`] };
  }
  const problems = tableDefinitionProblems(path, expected, value);
  return problems.length === 0 ? { table: value, problems } : { problems };
}

function tableDefinitionProblems(
  path: string,
  expected: string | undefined,
  table: CustomTableSchema,
): string[] {
  const problems: string[] = [];
  if (expected !== undefined && table.name !== expected) {
    problems.push(`${path}: table name is ${table.name}, expected ${expected}.`);
  }
  const seen = new Set<string>();
  for (const column of table.columns) {
    if (RESERVED_COLUMNS.has(column.name)) {
      problems.push(`${path}: column ${column.name} is managed by Dipper automatically.`);
    }
    if (seen.has(column.name)) {
      problems.push(`${path}: duplicate column ${column.name}.`);
    }
    seen.add(column.name);
  }
  return problems;
}

/** Parses all tables/*.yaml files from a custom app file map. */
export function parseTablesIn(files: Readonly<Record<string, string>>): {
  readonly tables: Record<string, CustomTableSchema>;
  readonly problems: string[];
} {
  const tables: Record<string, CustomTableSchema> = {};
  const problems: string[] = [];
  for (const [path, content] of Object.entries(files).toSorted(([a], [b]) => a.localeCompare(b))) {
    if (!path.startsWith("tables/")) {
      continue;
    }
    const parsed = parseTableFile(path, content);
    problems.push(...parsed.problems);
    if (parsed.table !== undefined) {
      tables[parsed.table.name] = parsed.table;
    }
  }
  return { tables, problems };
}

function isCodeSource(path: string): boolean {
  return path.startsWith("src/") && /\.(?:tsx|ts|jsx|js)$/.test(path);
}

function isValidFilePath(path: string): boolean {
  return Value.Check(CustomFilePath, path);
}

function checkFileLimits(files: Readonly<Record<string, string>>): string[] {
  const entries = Object.entries(files);
  const problems: string[] = [];
  if (entries.length > MAX_CUSTOM_FILES) {
    problems.push(`A custom app can have at most ${String(MAX_CUSTOM_FILES)} files.`);
  }
  let total = 0;
  for (const [path, content] of entries) {
    if (!isValidFilePath(path)) {
      problems.push(`Invalid custom app file path: ${path}.`);
      continue;
    }
    const bytes = Buffer.byteLength(content, "utf8");
    total += bytes;
    if (bytes > MAX_CUSTOM_FILE_BYTES) {
      problems.push(`${path} exceeds the ${String(MAX_CUSTOM_FILE_BYTES)} byte file size limit.`);
    }
  }
  if (total > MAX_CUSTOM_TOTAL_BYTES) {
    problems.push(
      `Custom app files total ${String(total)} bytes, over the ${String(MAX_CUSTOM_TOTAL_BYTES)} byte limit.`,
    );
  }
  return problems;
}

function checkFunctionDeclarations(
  capabilities: CustomCapabilities,
  files: Readonly<Record<string, string>>,
): string[] {
  const problems: string[] = [];
  const declared = new Set(capabilities.functions ?? []);
  for (const fn of declared) {
    const path = `functions/${fn}.py`;
    if (!Object.hasOwn(files, path)) {
      problems.push(`Declared Python function ${fn} is missing ${path}.`);
    }
  }
  for (const path of Object.keys(files)) {
    const fn = functionNameFromPath(path);
    if (fn !== undefined && !declared.has(fn)) {
      problems.push(
        `Python file ${path} isn't listed in custom.capabilities.functions. Declare it or remove the file.`,
      );
    }
  }
  return problems;
}

function checkDeclarations(
  capabilities: CustomCapabilities,
  files: Readonly<Record<string, string>>,
  tables: Readonly<Record<string, CustomTableSchema>>,
): { readonly problems: string[]; readonly preserved: string[] } {
  const declaredTables = new Set(capabilities.tables ?? []);
  const problems = [...declaredTables]
    // A file that is there but wrong already has its own problem.
    .filter((table) => !Object.hasOwn(files, `tables/${table}.yaml`))
    .map((table) => `Declared table ${table} is missing tables/${table}.yaml.`);
  const preserved = Object.keys(tables).filter((name) => !declaredTables.has(name));
  problems.push(...checkFunctionDeclarations(capabilities, files));
  return { problems, preserved };
}

function fileStatusesOf(
  files: Readonly<Record<string, string>>,
  publishedFiles: Readonly<Record<string, string>> | undefined,
): CustomFileStatus[] {
  const all = new Set([...Object.keys(publishedFiles ?? {}), ...Object.keys(files)]);
  return [...all]
    .toSorted()
    .filter(isValidFilePath)
    .map((path) => {
      const prev = publishedFiles?.[path];
      const next = files[path];
      if (next === undefined) {
        return { path, status: "removed" as const, bytes: 0 };
      }
      const bytes = Buffer.byteLength(next, "utf8");
      if (prev === undefined) {
        return { path, status: "added" as const, bytes };
      }
      return {
        path,
        status: prev === next ? ("unchanged" as const) : ("modified" as const),
        bytes,
      };
    });
}

function checkItem(name: string, ok: boolean, passed: string, failed: string): CustomCheckItem {
  return { name, status: ok ? "pass" : "fail", detail: ok ? passed : failed };
}

function entryCheckItem(
  entry: string,
  files: Readonly<Record<string, string>>,
  limitProblems: readonly string[],
): CustomCheckItem {
  const missing = Object.hasOwn(files, entry) ? [] : [`Entry ${entry} is missing.`];
  const problems = [...missing, ...limitProblems];
  return checkItem(
    "Entry & files",
    problems.length === 0,
    `Entry ${entry} present within size limits.`,
    problems.join(" "),
  );
}

function migrationCheckItem(
  { ok, changes }: CustomReview["migrations"],
  preservedTables: readonly string[],
): CustomCheckItem {
  const name = "Table migrations";
  if (ok && preservedTables.length > 0) {
    return {
      name,
      status: "warn",
      detail: `Additive-safe; preserving stored table(s): ${preservedTables.join(", ")}.`,
    };
  }
  return checkItem(
    name,
    ok,
    changes.length === 0
      ? "No schema changes."
      : `${String(changes.length)} safe additive schema change(s).`,
    "Destructive table schema changes are blocked in v1.",
  );
}

interface Declared {
  readonly capabilities: CustomCapabilities | undefined;
  readonly files: Readonly<Record<string, string>>;
}

/** What code may do and the files behind it, against what is published. */
export interface DeclaredReview extends Pick<
  CustomReview,
  "capabilities" | "migrations" | "tables"
> {
  /** What doesn't match, apart from what a change to a table would lose. */
  readonly problems: readonly string[];
  readonly checks: readonly CustomCheckItem[];
}

/**
 * Reviews what code may do: whether its functions and tables are there, what a publish adds or
 * takes away, and whether the records already saved still fit. `also` is what else doesn't match.
 */
export function reviewDeclared(
  { capabilities = {}, files }: Declared,
  published: Declared,
  also: readonly string[] = [],
): DeclaredReview {
  const { tables, problems: unread } = parseTablesIn(files);
  const declarations = checkDeclarations(capabilities, files, tables);
  const migrations = checkTableMigrations(parseTablesIn(published.files).tables, tables);
  const problems = [...unread, ...also, ...declarations.problems];
  return {
    capabilities: diffCapabilities(published.capabilities, capabilities),
    migrations,
    tables: Object.values(tables),
    problems,
    checks: [
      checkItem(
        "Declared capabilities",
        problems.length === 0,
        "Declared datasets, tables, functions, and actions match package files.",
        `${String(problems.length)} declaration mismatch(es).`,
      ),
      migrationCheckItem(migrations, declarations.preserved),
    ],
  };
}

interface ReviewCustomInput {
  readonly app: App;
  readonly files: Readonly<Record<string, string>>;
  readonly publishedApp?: App | undefined;
  readonly publishedFiles?: Readonly<Record<string, string>> | undefined;
}

interface ReviewedCustomApp {
  readonly review: CustomReview;
  readonly problems: string[];
}

/** Which published checks the draft removed or rewrote, so nobody weakens one unnoticed. */
function changedChecks(
  files: Readonly<Record<string, string>>,
  publishedFiles: Readonly<Record<string, string>> = {},
): CustomCheckItem[] {
  const published = Object.keys(publishedFiles).filter((path) =>
    Value.Check(CustomSavedPath, path),
  );
  const removed = published.filter((path) => files[path] === undefined);
  const edited = published.filter(
    (path) => files[path] !== undefined && files[path] !== publishedFiles[path],
  );
  const parts = [
    ...(removed.length === 0 ? [] : [`Removed ${listed(removed)}.`]),
    ...(edited.length === 0 ? [] : [`Edited ${listed(edited)}.`]),
  ];
  if (parts.length === 0) {
    return [];
  }
  const detail = `${parts.join(" ")} Make sure the draft still checks what matters.`;
  return [{ name: "Saved checks changed", status: "warn", detail }];
}

/**
 * Runs all static checks, capability diff, and migration verification for a custom app. The app
 * has passed `checkApp`, so its manifest isn't checked again.
 */
export function reviewCustomApp({
  app,
  files,
  publishedApp,
  publishedFiles,
}: ReviewCustomInput): ReviewedCustomApp {
  const custom = app.custom;
  if (custom === undefined) {
    throw new Error(`App ${app.id} is not a custom app.`);
  }
  const limitProblems = checkFileLimits(files);
  const declared = reviewDeclared(
    { capabilities: custom.capabilities, files },
    { capabilities: publishedApp?.custom?.capabilities, files: publishedFiles ?? {} },
    Object.hasOwn(files, custom.entry) ? [] : [`Custom app entry file ${custom.entry} is missing.`],
  );
  const safetyProblems = Object.entries(files)
    .filter(([path]) => isCodeSource(path))
    .flatMap(([path, content]) => sourceProblems(path, content));
  const checks: CustomCheckItem[] = [
    entryCheckItem(custom.entry, files, limitProblems),
    checkItem(
      "Packages & sandbox safety",
      safetyProblems.length === 0,
      "All imports are packages Dipper supplies, and no blocked browser patterns were found.",
      `${String(safetyProblems.length)} safety issue(s) found in src/.`,
    ),
    ...declared.checks,
  ];
  const tests = interactionProblems(files);
  if (tests.length > 0) {
    checks.push({ name: "Interaction files", status: "fail", detail: tests.join(" ") });
  }
  checks.push(...changedChecks(files, publishedFiles));
  const problems = [
    ...tests,
    ...limitProblems,
    ...declared.problems,
    ...safetyProblems,
    ...declared.migrations.problems,
  ];
  return {
    review: {
      files: fileStatusesOf(files, publishedFiles),
      capabilities: declared.capabilities,
      migrations: declared.migrations,
      checks,
      tables: declared.tables,
    },
    problems,
  };
}
