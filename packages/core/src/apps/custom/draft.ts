// Custom app lifecycle (concept/custom-apps.md): creating, editing, inspecting, checking,
// reviewing, publishing (one atomic git commit), discarding, and data-preserving code restore.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  CUSTOM_APP_RUNTIME,
  mergePreservedTables,
  type App,
  type CustomCapabilities,
  type CustomReview,
  type Dataset,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { parse, parseDocument, stringify, type Document } from "yaml";
import { accessNames, hasRole } from "../../access/access.ts";
import { readAccessFile } from "../../access/file.ts";
import type { Context } from "../../command.ts";
import { isVersion, stale, storeOf, versionConflict, type Stored } from "../../drafts/store.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { CommandError } from "../../errors.ts";
import { applyRepoChanges, type FileChange } from "../../repo/change.ts";
import { repoText } from "../../repo/files.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { checkApp } from "../check.ts";
import type { PublishedApp } from "../drafts/draft.ts";
import { appIn, changedSince, formatted, withSettings } from "../drafts/replay.ts";
import type { CustomDraft, DraftBody, DraftView } from "../drafts/schema.ts";
import { appFile, findApp, folderProblems, openApp } from "../files.ts";
import { appCan, canLock, canSee, mustEdit } from "../permissions.ts";
import { appCubeProblems } from "../validate.ts";
import { parseTablesIn, reviewCustomApp } from "./check.ts";
import { customFilesHash, customTreeAt, readCustomFiles } from "./files.ts";
import type { CustomCheckResult, CustomPackageView } from "./schema.ts";

type StoredDraft = Stored<DraftBody>;

const RESTORE_SETTINGS: readonly string[] = ["id", "owner", "locked", "access", "archived"];

function starterEntry(title: string): string {
  return `import { useEffect, useState } from "react";
import { dipper } from "@dipper/app-sdk";

interface Viewer {
  readonly email: string;
  readonly name: string;
  readonly role: string;
}

export default function App() {
  const [viewer, setViewer] = useState<Viewer | null>(null);

  useEffect(() => {
    let active = true;
    void dipper.user.current().then(
      (current) => {
        if (active) setViewer(current);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: 24,
        background: "var(--theme-page)",
        color: "var(--theme-text)",
        fontFamily: "var(--theme-font)",
      }}
    >
      <section
        style={{
          maxWidth: 720,
          padding: 24,
          background: "var(--theme-card)",
          border: "1px solid var(--theme-border)",
          borderRadius: "var(--theme-radius-card)",
          boxShadow: "var(--theme-shadow-card)",
        }}
      >
        <h1 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>
          {${JSON.stringify(title)}}
        </h1>
        <p style={{ margin: 0, fontSize: 14, color: "var(--theme-text-2)" }}>
          Ask Dipper to build your custom interface, datasets, and shared tables.
        </p>
        {viewer === null ? null : (
          <p style={{ margin: "12px 0 0", fontSize: 12, color: "var(--theme-text-3)" }}>
            Signed in as {viewer.name} ({viewer.role})
          </p>
        )}
      </section>
    </main>
  );
}
`;
}

function starterYaml(context: Context, input: CreateCustomInput, entry: string): string {
  const hasDatasets = Object.keys(input.datasets ?? {}).length > 0;
  const doc = {
    id: input.app,
    title: input.title,
    owner: context.person.email,
    icon: "sparkles",
    ...(hasDatasets ? { datasets: input.datasets } : {}),
    custom: {
      version: 1,
      runtime: CUSTOM_APP_RUNTIME,
      entry,
      capabilities: input.capabilities ?? {},
    },
    layout: [],
  };
  return stringify(doc, { lineWidth: 100 });
}

function parseCheckedApp(
  id: string,
  text: string,
  context: Context,
): { readonly app?: App; readonly problems: string[] } {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return { problems: doc.errors.map((error) => error.message) };
  }
  const checked = checkApp(doc.toJS(), context.weekStart);
  if (!checked.ok) {
    return { problems: [...checked.problems] };
  }
  const folder = folderProblems(id, checked.app);
  return folder.length === 0 ? { app: checked.app, problems: [] } : { problems: folder };
}

async function cubeProblems(context: Context, app: App): Promise<string[]> {
  const access = await readAccessFile(context.repoDir);
  const { repoDir, cube, weekStart } = context;
  return appCubeProblems(app, { repoDir, cube, weekStart, ...accessNames(access) });
}

/** True when the app is a published custom app or has an unpublished custom app draft. */
export async function isCustomApp(context: Context, id: string): Promise<boolean> {
  const stored = await context.drafts?.get(id);
  if (stored?.draft?.custom !== undefined) {
    return true;
  }
  const text = await repoText(context.repoDir, appFile(id));
  if (text === undefined) {
    return false;
  }
  return appIn(formatted(text), context.weekStart)?.custom !== undefined;
}

interface OpenedCustom {
  readonly app: App;
  readonly publishedText: string | undefined;
  readonly publishedFiles: Record<string, string> | undefined;
  readonly stored: StoredDraft;
}

async function openCustom(
  context: Context,
  id: string,
  { change }: { readonly change: boolean },
): Promise<OpenedCustom> {
  const stored = await storeOf(context.drafts).get(id);
  const publishedText = await repoText(context.repoDir, appFile(id));
  const app = await resolveCustomApp(context, id, publishedText, stored.draft, change);
  mustEdit(app, context.person);
  if (app.custom === undefined) {
    throw new CommandError("invalid_input", `${app.title} is not a custom app.`);
  }
  const publishedFiles =
    publishedText === undefined ? undefined : await readCustomFiles(context.repoDir, id);
  return { app, publishedText, publishedFiles, stored };
}

async function resolveCustomApp(
  context: Context,
  id: string,
  publishedText: string | undefined,
  draft: DraftBody | undefined,
  change: boolean,
): Promise<App> {
  if (publishedText !== undefined) {
    return change ? openApp(context, id) : findApp(context, id);
  }
  const baseText = draft?.custom?.appYaml ?? draft?.base.text;
  const app = baseText === undefined ? undefined : appIn(formatted(baseText), context.weekStart);
  if (app === undefined || !canSee(app, context.person)) {
    throw new CommandError("not_found", `There is no app ${id}.`);
  }
  return app;
}

/** The draft and its custom app, or not_found when the app has no draft. */
function customDraftIn(opened: OpenedCustom): {
  readonly draft: DraftBody;
  readonly custom: CustomDraft;
} {
  const draft = opened.stored.draft;
  if (draft?.custom === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  return { draft, custom: draft.custom };
}

interface MergedDraft {
  readonly appYaml: string;
  readonly drift: boolean;
}

/** The draft's app.yaml with the published app's newer settings, and whether anything else changed. */
function mergedDraft(opened: OpenedCustom, draft: DraftBody, custom: CustomDraft): MergedDraft {
  const live = opened.publishedText === undefined ? undefined : formatted(opened.publishedText);
  const { settings, drift } =
    live === undefined || draft.base.hash === null
      ? { settings: [], drift: false }
      : changedSince(formatted(draft.base.text), live);
  const filesDrift =
    opened.publishedFiles !== undefined &&
    custom.baseFilesHash !== null &&
    customFilesHash(opened.publishedFiles) !== custom.baseFilesHash;
  const working = formatted(custom.appYaml);
  const merged =
    live === undefined || settings.length === 0 ? working : withSettings(working, live, settings);
  return { appYaml: merged.toString(), drift: drift || filesDrift };
}

interface EvaluatedDraft extends MergedDraft {
  readonly app?: App;
  readonly review?: CustomReview;
  readonly problems: string[];
}

function evaluateDraft(
  context: Context,
  opened: OpenedCustom,
  draft: DraftBody,
  custom: CustomDraft,
): EvaluatedDraft {
  const merged = mergedDraft(opened, draft, custom);
  const { app, problems } = parseCheckedApp(draft.app, merged.appYaml, context);
  if (app?.custom === undefined) {
    return {
      ...merged,
      problems: problems.length > 0 ? problems : ["Custom app manifest is invalid."],
    };
  }
  const reviewed = reviewCustomApp({
    app,
    files: custom.files,
    publishedApp: opened.publishedText === undefined ? undefined : opened.app,
    publishedFiles: opened.publishedFiles,
  });
  return { ...merged, app, ...reviewed };
}

/** One line of a draft's history: who changed which files, when, and why. */
function receipt(
  context: Context,
  at: string,
  summary: string,
  files: readonly string[],
): CustomDraft["changes"][number] {
  return { id: randomUUID(), by: context.person.email, at, summary, files: files.toSorted() };
}

/** A draft based on the published app.yaml, or on its own when the app was never published. */
function newBody(
  context: Context,
  id: string,
  at: string,
  custom: CustomDraft,
  {
    published,
    prior,
  }: { readonly published?: string | undefined; readonly prior?: DraftBody | undefined } = {},
): DraftBody {
  return {
    app: id,
    base:
      published === undefined
        ? { text: custom.appYaml, hash: null }
        : { text: published, hash: hashOf(published) },
    entries: [],
    custom,
    createdAt: prior?.createdAt ?? at,
    createdBy: prior?.createdBy ?? context.person.email,
    updatedAt: at,
  };
}

function publishedFilesHash({ publishedFiles }: OpenedCustom): string | null {
  return publishedFiles === undefined ? null : customFilesHash(publishedFiles);
}

/**
 * Replaces a custom app's draft, or discards it when `next` returns null. The version is checked
 * under the repo write lock, before `next` runs.
 */
async function changeCustomDraft(
  context: Context,
  id: string,
  expected: number | undefined,
  action: "edit" | "discard",
  next: (opened: OpenedCustom) => DraftBody | null,
): Promise<void> {
  await withWriteLock(
    context.repoDir,
    async () => {
      const opened = await openCustom(context, id, { change: true });
      const { stored } = opened;
      if (expected !== undefined && !isVersion(stored, expected)) {
        throw versionConflict(id, stored, expected, { action, readWith: "app.draft.get" });
      }
      const body = next(opened);
      if ((await storeOf(context.drafts).update(id, stored.version, body)) === undefined) {
        throw stale(id);
      }
      if (body === null) {
        await context.customState?.clearDraftScope(id);
      }
    },
    { signal: context.signal },
  );
}

export interface CreateCustomInput {
  readonly app: string;
  readonly title: string;
  readonly entry?: string | undefined;
  readonly capabilities?: CustomCapabilities | undefined;
  readonly datasets?: Readonly<Record<string, Dataset>> | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
}

/** Starts a new private custom app draft under the repo write lock. */
export async function createCustomAppDraft(
  context: Context,
  input: CreateCustomInput,
): Promise<DraftView> {
  const store = storeOf(context.drafts);
  const entry = input.entry ?? "src/App.tsx";
  const files: Record<string, string> =
    input.files !== undefined && Object.keys(input.files).length > 0
      ? { ...input.files }
      : { [entry]: starterEntry(input.title) };
  const appYaml = starterYaml(context, input, entry);
  const parsed = parseCheckedApp(input.app, appYaml, context);
  if (parsed.app === undefined) {
    throw new CommandError("invalid_input", parsed.problems.join(" "));
  }
  const now = context.now().toISOString();
  await withWriteLock(
    context.repoDir,
    async () => {
      const stored = await store.get(input.app);
      if (
        stored.draft !== undefined ||
        (await repoText(context.repoDir, appFile(input.app))) !== undefined
      ) {
        throw new CommandError(
          "conflict",
          `There is already an app ${input.app}. Pick another id.`,
        );
      }
      const body = newBody(context, input.app, now, {
        appYaml,
        files,
        baseFilesHash: null,
        changes: [receipt(context, now, `create custom app ${input.title}`, Object.keys(files))],
      });
      if ((await store.update(input.app, stored.version, body)) === undefined) {
        throw new CommandError("conflict", `Someone created ${input.app} just now.`);
      }
    },
    { signal: context.signal },
  );
  return readCustomDraftView(context, input.app);
}

interface CustomFilePatchInput {
  readonly path: string;
  readonly find: string;
  readonly replace: string;
  readonly all?: boolean | undefined;
}

export interface EditCustomInput {
  readonly app: string;
  readonly version?: number | undefined;
  readonly summary?: string | undefined;
  readonly entry?: string | undefined;
  readonly capabilities?: CustomCapabilities | undefined;
  readonly datasets?: Readonly<Record<string, Dataset | null>> | undefined;
  readonly files?: Readonly<Record<string, string | null>> | undefined;
  readonly patches?: readonly CustomFilePatchInput[] | undefined;
}

function applyDatasetPatch(doc: Document, patch: Readonly<Record<string, Dataset | null>>): void {
  const existing = doc.get("datasets", false);
  const next: Record<string, unknown> =
    typeof existing === "object" && existing !== null
      ? Object.fromEntries(Object.entries(existing))
      : {};
  for (const [name, dataset] of Object.entries(patch)) {
    if (dataset === null) {
      Reflect.deleteProperty(next, name);
    } else {
      next[name] = dataset;
    }
  }
  if (Object.keys(next).length === 0) {
    doc.delete("datasets");
  } else {
    doc.set("datasets", next);
  }
}

function applyManifestPatch(
  yamlText: string,
  patch: Pick<EditCustomInput, "entry" | "capabilities" | "datasets">,
): string {
  const doc = formatted(yamlText);
  if (patch.entry !== undefined) {
    doc.setIn(["custom", "entry"], patch.entry);
  }
  if (patch.capabilities !== undefined) {
    doc.setIn(["custom", "capabilities"], patch.capabilities);
  }
  if (patch.datasets !== undefined) {
    applyDatasetPatch(doc, patch.datasets);
  }
  return doc.toString();
}

function applyFilePatch(
  files: Readonly<Record<string, string>>,
  patch: Readonly<Record<string, string | null>> | undefined,
): Record<string, string> {
  const next: Record<string, string> = { ...files };
  for (const [path, content] of Object.entries(patch ?? {})) {
    if (content === null) {
      Reflect.deleteProperty(next, path);
    } else {
      next[path] = content;
    }
  }
  return next;
}

function replaceInFile(current: string, patch: CustomFilePatchInput): string {
  const parts = current.split(patch.find);
  const count = parts.length - 1;
  if (count === 0) {
    throw new CommandError(
      "invalid_input",
      `Cannot patch ${patch.path}: target text was not found. Read the latest file with app.custom.get.`,
    );
  }
  if (count > 1 && patch.all !== true) {
    throw new CommandError(
      "invalid_input",
      `Cannot patch ${patch.path}: target text matched ${String(count)} times. Include more surrounding context or pass all: true.`,
    );
  }
  return parts.join(patch.replace);
}

function applyFilePatches(
  files: Readonly<Record<string, string>>,
  patches: readonly CustomFilePatchInput[] | undefined,
): Record<string, string> {
  const next: Record<string, string> = { ...files };
  for (const patch of patches ?? []) {
    const current = Object.hasOwn(next, patch.path) ? next[patch.path] : undefined;
    if (current === undefined) {
      throw new CommandError(
        "invalid_input",
        `Cannot patch ${patch.path}: file does not exist in this app.`,
      );
    }
    next[patch.path] = replaceInFile(current, patch);
  }
  return next;
}

function defaultEditSummary(input: EditCustomInput, touched: readonly string[]): string {
  if (input.summary !== undefined) {
    return input.summary;
  }
  const parts: string[] = [];
  if (touched.length === 1 && touched[0] !== undefined) {
    parts.push(`update ${touched[0]}`);
  } else if (touched.length > 1) {
    parts.push(`update ${String(touched.length)} files`);
  }
  if (input.capabilities !== undefined) {
    parts.push("update capabilities");
  }
  if (input.datasets !== undefined) {
    parts.push("update datasets");
  }
  if (input.entry !== undefined) {
    parts.push(`set entry to ${input.entry}`);
  }
  return parts.length > 0 ? parts.join(", ") : "edit custom app";
}

function hasEditPatch(input: EditCustomInput): boolean {
  return (
    input.entry !== undefined ||
    input.capabilities !== undefined ||
    input.datasets !== undefined ||
    (input.files !== undefined && Object.keys(input.files).length > 0) ||
    (input.patches !== undefined && input.patches.length > 0)
  );
}

function buildEditedBody(
  context: Context,
  opened: OpenedCustom,
  input: EditCustomInput,
  now: string,
): DraftBody {
  const existingDraft = opened.stored.draft;
  const baseCustom: CustomDraft = existingDraft?.custom ?? {
    appYaml: opened.publishedText ?? "",
    files: opened.publishedFiles ?? {},
    baseFilesHash: publishedFilesHash(opened),
    changes: [],
  };
  const nextYaml = applyManifestPatch(baseCustom.appYaml, input);
  const checked = parseCheckedApp(input.app, nextYaml, context);
  if (checked.app === undefined) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  const touched = [
    ...new Set([
      ...Object.keys(input.files ?? {}),
      ...(input.patches ?? []).map(({ path }) => path),
    ]),
  ];
  const nextCustom: CustomDraft = {
    ...baseCustom,
    appYaml: nextYaml,
    files: applyFilePatches(applyFilePatch(baseCustom.files, input.files), input.patches),
    changes: [
      ...baseCustom.changes,
      receipt(context, now, defaultEditSummary(input, touched), touched),
    ],
  };
  return existingDraft === undefined
    ? newBody(context, input.app, now, nextCustom, { published: opened.publishedText })
    : { ...existingDraft, custom: nextCustom, updatedAt: now };
}

/** Edits a custom app's shared draft atomically (starting a draft from published files if needed). */
export async function editCustomAppDraft(
  context: Context,
  input: EditCustomInput,
): Promise<DraftView> {
  if (!hasEditPatch(input)) {
    throw new CommandError(
      "invalid_input",
      "Provide at least one change to files, patches, capabilities, datasets, or entry.",
    );
  }
  const now = context.now().toISOString();
  await changeCustomDraft(context, input.app, input.version, "edit", (opened) =>
    buildEditedBody(context, opened, input, now),
  );
  return readCustomDraftView(context, input.app);
}

/** Reads the DraftView for a custom app draft, including capability diff, migrations, and checks. */
export async function readCustomDraftView(context: Context, id: string): Promise<DraftView> {
  const opened = await openCustom(context, id, { change: false });
  const { draft, custom } = customDraftIn(opened);
  const { app, review, drift, problems } = evaluateDraft(context, opened, draft, custom);
  return {
    id: draft.app,
    version: opened.stored.version,
    published: opened.publishedText !== undefined,
    app: app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: custom.changes.map(({ files: _files, ...change }) => change),
    ...(review === undefined ? {} : { customReview: review }),
    changed: [],
    drift,
    problems,
  };
}

async function readDraftPackage(
  context: Context,
  id: string,
  paths?: readonly string[],
): Promise<CustomPackageView> {
  if (!hasRole(context.person, "editor")) {
    throw new CommandError("forbidden", "Only editors can read an app's draft.");
  }
  const opened = await openCustom(context, id, { change: false });
  const { draft, custom } = customDraftIn(opened);
  const { app, review, problems } = evaluateDraft(context, opened, draft, custom);
  if (app === undefined || review === undefined) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${opened.app.title} is invalid: ${problems.join(" ")}`,
    );
  }
  return {
    id,
    app,
    draft: true,
    files: filterFiles(custom.files, paths),
    tables: review.tables,
    review,
    problems,
  };
}

/** Reads a custom app's package files and checks (published or draft). */
export async function readCustomPackage(
  context: Context,
  id: string,
  draft = false,
  paths?: readonly string[],
): Promise<CustomPackageView> {
  if (draft) {
    return readDraftPackage(context, id, paths);
  }
  const app = await openApp(context, id);
  if (app.custom === undefined) {
    throw new CommandError("invalid_input", `${app.title} is not a custom app.`);
  }
  const files = await readCustomFiles(context.repoDir, id);
  const { review, problems } = reviewCustomApp({
    app,
    files,
    publishedApp: app,
    publishedFiles: files,
  });
  return {
    id,
    app,
    draft: false,
    files: filterFiles(files, paths),
    tables: review.tables,
    review,
    problems,
  };
}

function filterFiles(
  files: Readonly<Record<string, string>>,
  paths: readonly string[] | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).filter(([path]) => paths === undefined || paths.includes(path)),
  );
}

/** Runs all static, capability, migration, and Cube checks on a custom app (published or draft). */
export async function checkCustomPackage(
  context: Context,
  id: string,
  draft = false,
): Promise<CustomCheckResult> {
  const pkg = await readCustomPackage(context, id, draft);
  const cube = await cubeProblems(context, pkg.app);
  const problems = [...pkg.problems, ...cube];
  return { id, ok: problems.length === 0, draft, problems, review: pkg.review };
}

function customPublishMessage(
  title: string,
  changes: CustomDraft["changes"],
  created: boolean,
): string {
  const summaries = changes.map((c) => c.summary).filter((s, i, all) => s !== all[i - 1]);
  if (summaries.length === 0) {
    return `${title}: ${created ? "create custom app" : "publish"}`;
  }
  return `${title}: ${summaries.slice(-4).join(", ")}`;
}

function fileChangesForPublish(
  id: string,
  appYaml: string,
  beforeYaml: string | undefined,
  files: Readonly<Record<string, string>>,
  publishedFiles: Readonly<Record<string, string>> | undefined,
): FileChange[] {
  const changes: FileChange[] = [];
  if (appYaml !== beforeYaml) {
    changes.push({ file: appFile(id), before: beforeYaml, text: appYaml });
  }
  const prev = publishedFiles ?? {};
  const all = new Set([...Object.keys(prev), ...Object.keys(files)]);
  for (const rel of [...all].toSorted()) {
    if (prev[rel] !== files[rel]) {
      changes.push({ file: join("apps", id, rel), before: prev[rel], text: files[rel] });
    }
  }
  return changes;
}

function publishConflict(id: string): CommandError {
  return new CommandError(
    "conflict",
    `The draft of ${id} changed since you read it. Read it again with app.draft.get, then publish that version.`,
  );
}

async function clearPublishedDraft(
  context: Context,
  id: string,
  marked: number,
): Promise<string | undefined> {
  try {
    const cleared = await storeOf(context.drafts).update(id, marked, null);
    return cleared === undefined ? "Published, but the draft remains." : undefined;
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    return `Published, but the draft remains: ${error.message}`;
  }
}

/** Publishes a custom app draft atomically as one git commit after running all checks. */
export async function publishCustomDraft(
  context: Context,
  id: string,
  expected?: number,
): Promise<PublishedApp> {
  const checked = await openCustom(context, id, { change: true });
  if (expected !== undefined && !isVersion(checked.stored, expected)) {
    throw versionConflict(id, checked.stored, expected, {
      action: "publish",
      readWith: "app.draft.get",
    });
  }
  const { draft, custom } = customDraftIn(checked);
  const evaluated = evaluateDraft(context, checked, draft, custom);
  if (evaluated.drift) {
    throw new CommandError(
      "conflict",
      `The published files of ${checked.app.title} changed outside this draft since it started. Discard or update the draft before publishing so those changes aren't overwritten.`,
    );
  }
  const cube = evaluated.app === undefined ? [] : await cubeProblems(context, evaluated.app);
  const problems = [...evaluated.problems, ...cube];
  if (evaluated.app === undefined || problems.length > 0) {
    throw new CommandError("invalid_input", `The draft can't be published: ${problems.join(" ")}`);
  }
  const app = evaluated.app;
  const message = customPublishMessage(
    app.title,
    custom.changes,
    checked.publishedText === undefined,
  );
  return commitCustomPublish(context, {
    id,
    app,
    draft,
    checked,
    appYaml: evaluated.appYaml,
    files: custom.files,
    message,
  });
}

function publishedUnchanged(opened: OpenedCustom, checked: OpenedCustom): boolean {
  return (
    isVersion(opened.stored, checked.stored.version) &&
    opened.publishedText === checked.publishedText &&
    customFilesHash(opened.publishedFiles ?? {}) === customFilesHash(checked.publishedFiles ?? {})
  );
}

async function commitCustomPublish(
  context: Context,
  input: {
    readonly id: string;
    readonly app: App;
    readonly draft: DraftBody;
    readonly checked: OpenedCustom;
    readonly appYaml: string;
    readonly files: Readonly<Record<string, string>>;
    readonly message: string;
  },
): Promise<PublishedApp> {
  const { id, app, draft, checked, appYaml, files, message } = input;
  return withWriteLock(
    context.repoDir,
    async ({ gitRoot }) => {
      const opened = await openCustom(context, id, { change: true });
      if (!publishedUnchanged(opened, checked)) {
        throw publishConflict(id);
      }
      const sent = { hash: hashOf(appYaml), entries: [] };
      const marked = await storeOf(context.drafts).update(id, opened.stored.version, {
        ...draft,
        sent,
      });
      if (marked === undefined) {
        throw publishConflict(id);
      }
      const changes = fileChangesForPublish(
        id,
        appYaml,
        opened.publishedText,
        files,
        opened.publishedFiles,
      );
      if (changes.length > 0) {
        await applyRepoChanges(context, changes, message, gitRoot, false);
      }
      const warning = await clearPublishedDraft(context, id, marked);
      await context.customState?.clearDraftScope(id);
      return warning === undefined ? { app, message } : { app, message, warning };
    },
    { signal: context.signal },
  );
}

/** Discards a custom app draft, keeping any published files untouched. */
export async function discardCustomDraft(
  context: Context,
  id: string,
  expected?: number,
): Promise<void> {
  await changeCustomDraft(context, id, expected, "discard", (opened) => {
    customDraftIn(opened);
    return null;
  });
}

function accessIn(text: string): unknown {
  const value: unknown = parse(text);
  return typeof value === "object" && value !== null && "access" in value
    ? value.access
    : undefined;
}

function buildRestoredFiles(
  snapshotFiles: Readonly<Record<string, string>>,
  tables: Readonly<Record<string, unknown>>,
): Record<string, string> {
  return Object.fromEntries([
    ...Object.entries(snapshotFiles).filter(([path]) => !path.startsWith("tables/")),
    ...Object.entries(tables).map(([name, schema]): [string, string] => [
      `tables/${name}.yaml`,
      stringify(schema, { lineWidth: 100 }),
    ]),
  ]);
}

function prepareRestoredPackage(
  context: Context,
  id: string,
  commit: string,
  opened: OpenedCustom,
  snapshot: { readonly appYaml: string; readonly files: Record<string, string> },
): { readonly appYaml: string; readonly files: Record<string, string>; readonly summary: string } {
  if (
    !Value.Equal(accessIn(snapshot.appYaml), opened.app.access) &&
    !canLock(opened.app, context.person)
  ) {
    throw new CommandError(
      "forbidden",
      "That version was shared with different people, so only the app's owner and admins can restore it.",
    );
  }
  const merged = mergePreservedTables(
    parseTablesIn(opened.publishedFiles ?? {}).tables,
    parseTablesIn(snapshot.files).tables,
  );
  if (!merged.ok) {
    throw new CommandError(
      "invalid_input",
      `Cannot restore ${commit.slice(0, 7)} safely: ${merged.problems.join(" ")}`,
    );
  }
  const appYaml = withSettings(
    formatted(snapshot.appYaml),
    formatted(opened.publishedText ?? snapshot.appYaml),
    RESTORE_SETTINGS,
  ).toString();
  const checked = parseCheckedApp(id, appYaml, context);
  if (checked.app === undefined || checked.app.custom === undefined) {
    throw new CommandError("invalid_input", "That version of the custom app no longer checks.");
  }
  const files = buildRestoredFiles(snapshot.files, merged.tables);
  const preservedCount = merged.preservedTables.length + merged.preservedColumns.length;
  const summary =
    preservedCount > 0
      ? `restore code from ${commit.slice(0, 7)} (preserving stored table schemas)`
      : `restore the version from ${commit.slice(0, 7)}`;
  return { appYaml, files, summary };
}

/**
 * Restores an earlier published code version of a custom app into its shared draft while
 * preserving live table schemas so stored operational data is never lost (concept/custom-apps.md).
 */
export async function restoreCustomVersion(
  context: Context,
  id: string,
  commit: string,
  replace: boolean,
  expected?: number,
): Promise<DraftView> {
  const opened = await openCustom(context, id, { change: true });
  const snapshot = await customTreeAt(context.repoDir, id, commit);
  if (snapshot === undefined) {
    throw new CommandError("not_found", `The app ${id} has no version at ${commit}.`);
  }
  const { appYaml, files, summary } = prepareRestoredPackage(context, id, commit, opened, snapshot);
  const now = context.now().toISOString();
  await changeCustomDraft(context, id, expected, "edit", (current) => {
    const prior = current.stored.draft;
    const existingChanges = prior?.custom?.changes.length ?? 0;
    if (existingChanges > 0 && !replace) {
      throw new CommandError(
        "conflict",
        `The draft already has ${String(existingChanges)} changes. Restore with replace: true to discard them.`,
      );
    }
    const custom: CustomDraft = {
      appYaml,
      files,
      baseFilesHash: publishedFilesHash(current),
      changes: [{ ...receipt(context, now, summary, Object.keys(files)), commit }],
    };
    return newBody(context, id, now, custom, { published: current.publishedText, prior });
  });
  return readCustomDraftView(context, id);
}
