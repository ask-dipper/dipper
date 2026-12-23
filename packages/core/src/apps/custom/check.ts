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
  type CustomApp,
  type CustomCheckItem,
  type CustomFileStatus,
  type CustomReview,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { describeErrors } from "../../schema/describe.ts";
import { listed } from "../../listed.ts";
import { interactionProblems } from "./interaction.ts";

/** Curated package catalog available to custom app browser code (concept/custom-apps.md). */
const CUSTOM_APP_CATALOG = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "@dipper/app-sdk",
  "@dipper/ui",
  "@dipper/charts",
  "lucide-react",
  "@tanstack/react-table",
  "@tanstack/react-virtual",
  "recharts",
  "echarts",
  "d3",
  "plotly.js",
  "zod",
  "zustand",
  "date-fns",
  "clsx",
  "tailwind-merge",
  "radix-ui",
]);

const CATALOG_PREFIXES = ["@radix-ui/", "date-fns/", "d3-", "echarts/", "lucide-react/"];
const RESERVED_COLUMNS = new Set(["created_at", "updated_at", "updated_by"]);

const IMPORT_RE =
  /(?:^|[\n;])\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

const UNSAFE_PATTERNS: readonly { readonly pattern: RegExp; readonly message: string }[] = [
  {
    pattern: /\bdocument\.cookie\b/,
    message: "references document.cookie, which is blocked in the sandbox",
  },
  {
    pattern: /\bwindow\.(?:parent|top)\b/,
    message: "references window.parent or window.top; use @dipper/app-sdk instead",
  },
  {
    pattern: /\b(?:localStorage|sessionStorage)\b/,
    message: "uses browser storage directly; use dipper.preferences instead",
  },
  {
    pattern: /\b(?:eval\s*\(|new\s+Function\b)/,
    message: "uses dynamic code evaluation (eval / new Function), which is disallowed",
  },
  {
    pattern: /\b(?:fetch|WebSocket|EventSource)\s*\(\s*["'`]https?:\/\//i,
    message: "makes an external network request, which is blocked by CSP",
  },
  {
    pattern: /\bnew\s+XMLHttpRequest\b/,
    message: "uses XMLHttpRequest, which is blocked by CSP",
  },
];

function hasNonCustomFields(app: App): boolean {
  return (
    !Array.isArray(app.layout) ||
    app.layout.length !== 0 ||
    app.workbook !== undefined ||
    app.document !== undefined ||
    app.sketch !== undefined ||
    app.callouts !== undefined
  );
}

/** Checks the custom block of app.yaml itself (called by checkApp). */
export function customAppProblems(app: App): string[] {
  if (app.custom === undefined) {
    return [];
  }
  const problems = hasNonCustomFields(app)
    ? ["A custom app needs an empty layout and no workbook or sketch fields."]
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
  const value: unknown = doc.toJS();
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

function isCatalogImport(specifier: string): boolean {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return true;
  }
  if (CUSTOM_APP_CATALOG.has(specifier)) {
    return true;
  }
  return CATALOG_PREFIXES.some((prefix) => specifier.startsWith(prefix));
}

function sourceFileProblems(path: string, content: string): string[] {
  const problems: string[] = [];
  for (const match of content.matchAll(IMPORT_RE)) {
    const specifier = match[1] ?? match[2];
    if (specifier !== undefined && !isCatalogImport(specifier)) {
      problems.push(
        `${path}: import "${specifier}" isn't in Dipper's curated library catalog for custom apps.`,
      );
    }
  }
  for (const rule of UNSAFE_PATTERNS) {
    if (rule.pattern.test(content)) {
      problems.push(`${path}: ${rule.message}.`);
    }
  }
  return problems;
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
  custom: CustomApp,
  files: Readonly<Record<string, string>>,
): string[] {
  const problems: string[] = [];
  const declared = new Set(custom.capabilities.functions ?? []);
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
  custom: CustomApp,
  files: Readonly<Record<string, string>>,
  tables: Readonly<Record<string, CustomTableSchema>>,
): { readonly problems: string[]; readonly preserved: string[] } {
  const problems = Object.hasOwn(files, custom.entry)
    ? []
    : [`Custom app entry file ${custom.entry} is missing.`];
  const declaredTables = new Set(custom.capabilities.tables ?? []);
  for (const table of declaredTables) {
    if (!Object.hasOwn(tables, table)) {
      problems.push(`Declared table ${table} is missing tables/${table}.yaml.`);
    }
  }
  const preserved = Object.keys(tables).filter((name) => !declaredTables.has(name));
  problems.push(...checkFunctionDeclarations(custom, files));
  return { problems, preserved };
}

function fileStatusesOf(
  files: Readonly<Record<string, string>>,
  publishedFiles: Readonly<Record<string, string>> | undefined,
): CustomFileStatus[] {
  const all = new Set([...Object.keys(publishedFiles ?? {}), ...Object.keys(files)]);
  return [...all]
    .toSorted()
    .filter((path) => Value.Check(CustomFilePath, path))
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

function migrationCheckItem(
  migrationOk: boolean,
  migrationChanges: number,
  preservedTables: readonly string[],
): CustomCheckItem {
  if (!migrationOk) {
    return {
      name: "Table migrations",
      status: "fail",
      detail: "Destructive table schema changes are blocked in v1.",
    };
  }
  if (preservedTables.length > 0) {
    return {
      name: "Table migrations",
      status: "warn",
      detail: `Additive-safe; preserving stored table(s): ${preservedTables.join(", ")}.`,
    };
  }
  return {
    name: "Table migrations",
    status: "pass",
    detail:
      migrationChanges === 0
        ? "No schema changes."
        : `${String(migrationChanges)} safe additive schema change(s).`,
  };
}

function buildChecks(options: {
  readonly entryExists: boolean;
  readonly entry: string;
  readonly limitProblems: readonly string[];
  readonly safetyProblems: readonly string[];
  readonly declarationProblems: readonly string[];
  readonly migrationOk: boolean;
  readonly migrationChanges: number;
  readonly preservedTables: readonly string[];
}): CustomCheckItem[] {
  return [
    {
      name: "Entry & files",
      status: options.entryExists && options.limitProblems.length === 0 ? "pass" : "fail",
      detail: options.entryExists
        ? `Entry ${options.entry} present within size limits.`
        : `Entry ${options.entry} is missing.`,
    },
    {
      name: "Catalog & sandbox safety",
      status: options.safetyProblems.length === 0 ? "pass" : "fail",
      detail:
        options.safetyProblems.length === 0
          ? "All imports are in the curated catalog and no blocked browser patterns were found."
          : `${String(options.safetyProblems.length)} safety issue(s) found in src/.`,
    },
    {
      name: "Declared capabilities",
      status: options.declarationProblems.length === 0 ? "pass" : "fail",
      detail:
        options.declarationProblems.length === 0
          ? "Declared datasets, tables, functions, and actions match package files."
          : `${String(options.declarationProblems.length)} declaration mismatch(es).`,
    },
    migrationCheckItem(options.migrationOk, options.migrationChanges, options.preservedTables),
  ];
}

export interface ReviewCustomInput {
  readonly app: App;
  readonly files: Readonly<Record<string, string>>;
  readonly publishedApp?: App | undefined;
  readonly publishedFiles?: Readonly<Record<string, string>> | undefined;
}

export interface ReviewedCustomApp {
  readonly review: CustomReview;
  readonly problems: readonly string[];
  readonly tables: Record<string, CustomTableSchema>;
}

/** Which published checks the draft removed or rewrote, so nobody weakens one unnoticed. */
function changedChecks(
  files: Readonly<Record<string, string>>,
  publishedFiles: Readonly<Record<string, string>> = {},
): string | undefined {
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
  return parts.length === 0
    ? undefined
    : `${parts.join(" ")} Make sure the draft still checks what matters.`;
}

/** Runs all static checks, capability diff, and migration verification for a custom app. */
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
  const manifestProblems = customAppProblems(app);
  const parsed = parseTablesIn(files);
  const publishedParsed = parseTablesIn(publishedFiles ?? {});
  const declarations = checkDeclarations(custom, files, parsed.tables);
  const safetyProblems = Object.entries(files)
    .filter(([path]) => isCodeSource(path))
    .flatMap(([path, content]) => sourceFileProblems(path, content));
  const capabilities = diffCapabilities(publishedApp?.custom?.capabilities, custom.capabilities);
  const migrations = checkTableMigrations(publishedParsed.tables, parsed.tables);
  const checks = buildChecks({
    entryExists: Object.hasOwn(files, custom.entry),
    entry: custom.entry,
    limitProblems,
    safetyProblems,
    declarationProblems: [...manifestProblems, ...declarations.problems, ...parsed.problems],
    migrationOk: migrations.ok,
    migrationChanges: migrations.changes.length,
    preservedTables: declarations.preserved,
  });
  const tests = interactionProblems(files);
  if (tests.length > 0) {
    checks.push({ name: "Interaction files", status: "fail", detail: tests.join(" ") });
  }
  const changed = changedChecks(files, publishedFiles);
  if (changed !== undefined) {
    checks.push({ name: "Saved checks changed", status: "warn", detail: changed });
  }
  const problems = [
    ...tests,
    ...limitProblems,
    ...manifestProblems,
    ...parsed.problems,
    ...declarations.problems,
    ...safetyProblems,
    ...migrations.problems,
  ];
  return {
    review: {
      files: fileStatusesOf(files, publishedFiles),
      capabilities,
      migrations,
      checks,
      tables: Object.values(parsed.tables),
    },
    problems,
    tables: parsed.tables,
  };
}
