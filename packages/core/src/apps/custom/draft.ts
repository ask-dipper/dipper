// Custom app lifecycle (concept/custom-apps.md): creating, editing, inspecting, checking,
// reviewing, publishing (one atomic git commit), discarding, and data-preserving code restore.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  CUSTOM_APP_RUNTIME,
  mergePreservedTables,
  type App,
  type CustomCapabilities,
  type CustomSavedChecks,
  type CustomFilePath,
  type CustomReview,
  type Dataset,
} from "@dipper/contracts";
import { Value } from "typebox/value";
import { parse, parseDocument, stringify, type Document } from "yaml";
import { accessNames, hasRole } from "../../access/access.ts";
import { readAccessFile } from "../../access/file.ts";
import type { Context } from "../../command.ts";
import { isVersion, stale, storeOf, versionConflict, type Stored } from "../../drafts/store.ts";
import { CommandError } from "../../errors.ts";
import { applyRepoChanges, type FileChange } from "../../repo/change.ts";
import { repoText } from "../../repo/files.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { checkApp } from "../check.ts";
import type { PublishedApp } from "../drafts/draft.ts";
import { appIn, changedSince, formatted, hashOf, withSettings } from "../drafts/replay.ts";
import type { CustomDraft, DraftBody, DraftView } from "../drafts/schema.ts";
import { appFile, findApp, folderProblems, openApp } from "../files.ts";
import { appCan, canLock, canSee, mustEdit } from "../permissions.ts";
import { appCubeProblems } from "../validate.ts";
import { parseTablesIn, reviewCustomApp, type ReviewedCustomApp } from "./check.ts";
import { customFilesHash, customTreeAt, readCustomFiles } from "./files.ts";
import { mustAcknowledge, savedChecks, withSavedProblems } from "./saved-checks.ts";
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

function starterYaml(options: {
  readonly id: string;
  readonly title: string;
  readonly owner: string;
  readonly entry: string;
  readonly capabilities: CustomCapabilities;
  readonly datasets?: Readonly<Record<string, Dataset>> | undefined;
}): string {
  const hasDatasets = options.datasets !== undefined && Object.keys(options.datasets).length > 0;
  const doc = {
    id: options.id,
    title: options.title,
    owner: options.owner,
    icon: "sparkles",
    ...(hasDatasets ? { datasets: options.datasets } : {}),
    custom: {
      version: 1,
      runtime: CUSTOM_APP_RUNTIME,
      entry: options.entry,
      capabilities: options.capabilities,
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

/** True when the app currently has an open custom app draft. */
async function hasCustomDraft(context: Context, id: string): Promise<boolean> {
  const stored = await context.drafts?.get(id);
  return stored?.draft?.custom !== undefined;
}

/** True when the app is a published custom app or has an unpublished custom app draft. */
export async function isCustomApp(context: Context, id: string): Promise<boolean> {
  if (await hasCustomDraft(context, id)) {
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

interface EvaluatedDraft {
  readonly app: App | undefined;
  readonly appYaml: string;
  readonly files: Record<string, string>;
  readonly drift: boolean;
  readonly problems: string[];
  readonly reviewed: ReviewedCustomApp | undefined;
}

function evaluateDraft(
  context: Context,
  opened: OpenedCustom,
  draft: DraftBody,
  custom: CustomDraft,
): EvaluatedDraft {
  const liveDoc = opened.publishedText === undefined ? undefined : formatted(opened.publishedText);
  const { settings, drift: yamlDrift } =
    liveDoc === undefined || draft.base.hash === null
      ? { settings: [], drift: false }
      : changedSince(formatted(draft.base.text), liveDoc);
  const filesDrift =
    opened.publishedFiles !== undefined &&
    custom.baseFilesHash !== null &&
    customFilesHash(opened.publishedFiles) !== custom.baseFilesHash;
  const workingDoc =
    liveDoc === undefined || settings.length === 0
      ? formatted(custom.appYaml)
      : withSettings(formatted(custom.appYaml), liveDoc, settings);
  const appYaml = workingDoc.toString();
  return finalizeEvaluation(
    context,
    opened,
    draft.app,
    appYaml,
    custom.files,
    yamlDrift || filesDrift,
  );
}

function finalizeEvaluation(
  context: Context,
  opened: OpenedCustom,
  id: string,
  appYaml: string,
  files: Record<string, string>,
  drift: boolean,
): EvaluatedDraft {
  const parsed = parseCheckedApp(id, appYaml, context);
  if (parsed.app === undefined || parsed.app.custom === undefined) {
    return {
      app: undefined,
      appYaml,
      files,
      drift,
      problems: parsed.problems.length > 0 ? parsed.problems : ["Custom app manifest is invalid."],
      reviewed: undefined,
    };
  }
  const publishedApp =
    opened.publishedText === undefined
      ? undefined
      : appIn(formatted(opened.publishedText), context.weekStart);
  const reviewed = reviewCustomApp({
    app: parsed.app,
    files,
    publishedApp,
    publishedFiles: opened.publishedFiles,
  });
  return { app: parsed.app, appYaml, files, drift, problems: [...reviewed.problems], reviewed };
}

/** How the draft's saved checks went on this version, when it has any. */
async function savedIn(
  context: Context,
  { app, files }: Pick<EvaluatedDraft, "app" | "files">,
): Promise<CustomSavedChecks | undefined> {
  return app === undefined ? undefined : savedChecks(context, app, files);
}

async function toDraftView(
  context: Context,
  opened: OpenedCustom,
  draft: DraftBody,
  custom: CustomDraft,
  evaluated: EvaluatedDraft,
): Promise<DraftView> {
  const saved = await savedIn(context, evaluated);
  return {
    id: draft.app,
    version: opened.stored.version,
    published: opened.publishedText !== undefined,
    app: evaluated.app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: custom.changes.map(({ id, by, at, summary, commit }) => ({
      id,
      by,
      at,
      summary,
      ...(commit === undefined ? {} : { commit }),
    })),
    ...(evaluated.reviewed === undefined
      ? {}
      : { customReview: withSaved(evaluated.reviewed.review, saved) }),
    changed: [],
    drift: evaluated.drift,
    problems: withSavedProblems(evaluated.problems, saved),
  };
}

const withSaved = (review: CustomReview, saved: CustomSavedChecks | undefined): CustomReview =>
  saved === undefined ? review : { ...review, saved };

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
  const appYaml = starterYaml({
    id: input.app,
    title: input.title,
    owner: context.person.email,
    entry,
    capabilities: input.capabilities ?? {},
    datasets: input.datasets,
  });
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
      const body = buildCreatedBody(context, input, appYaml, files, now);
      if ((await store.update(input.app, stored.version, body)) === undefined) {
        throw new CommandError("conflict", `Someone created ${input.app} just now.`);
      }
    },
    { signal: context.signal },
  );
  return readCustomDraftView(context, input.app);
}

function buildCreatedBody(
  context: Context,
  input: CreateCustomInput,
  appYaml: string,
  files: Record<string, string>,
  now: string,
): DraftBody {
  return {
    app: input.app,
    base: { text: appYaml, hash: null },
    entries: [],
    custom: {
      appYaml,
      files,
      baseFilesHash: null,
      changes: [
        {
          id: randomUUID(),
          by: context.person.email,
          at: now,
          summary: `create custom app ${input.title}`,
          files: Object.keys(files).toSorted(),
        },
      ],
    },
    createdAt: now,
    createdBy: context.person.email,
    updatedAt: now,
  };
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
  if (!doc.has("custom")) {
    throw new CommandError("invalid_input", "App manifest is missing its custom block.");
  }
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
): { readonly next: Record<string, string>; readonly touched: CustomFilePath[] } {
  const next: Record<string, string> = { ...files };
  const touched: CustomFilePath[] = [];
  for (const [path, content] of Object.entries(patch ?? {})) {
    touched.push(path);
    if (content === null) {
      Reflect.deleteProperty(next, path);
    } else {
      next[path] = content;
    }
  }
  return { next, touched: touched.toSorted() };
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
): { readonly next: Record<string, string>; readonly touched: CustomFilePath[] } {
  const next: Record<string, string> = { ...files };
  const touched = new Set<CustomFilePath>();
  for (const patch of patches ?? []) {
    const current = Object.hasOwn(next, patch.path) ? next[patch.path] : undefined;
    if (current === undefined) {
      throw new CommandError(
        "invalid_input",
        `Cannot patch ${patch.path}: file does not exist in this app.`,
      );
    }
    next[patch.path] = replaceInFile(current, patch);
    touched.add(patch.path);
  }
  return { next, touched: [...touched].toSorted() };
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
    baseFilesHash:
      opened.publishedFiles === undefined ? null : customFilesHash(opened.publishedFiles),
    changes: [],
  };
  const nextYaml = applyManifestPatch(baseCustom.appYaml, input);
  const checked = parseCheckedApp(input.app, nextYaml, context);
  if (checked.app === undefined) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  const fileStep = applyFilePatch(baseCustom.files, input.files);
  const patchStep = applyFilePatches(fileStep.next, input.patches);
  const nextFiles = patchStep.next;
  const touched = [...new Set([...fileStep.touched, ...patchStep.touched])].toSorted();
  const nextCustom: CustomDraft = {
    ...baseCustom,
    appYaml: nextYaml,
    files: nextFiles,
    changes: [
      ...baseCustom.changes,
      {
        id: randomUUID(),
        by: context.person.email,
        at: now,
        summary: defaultEditSummary(input, touched),
        files: touched,
      },
    ],
  };
  if (existingDraft !== undefined) {
    return { ...existingDraft, custom: nextCustom, updatedAt: now };
  }
  return {
    app: input.app,
    base: {
      text: opened.publishedText ?? nextYaml,
      hash: opened.publishedText === undefined ? null : hashOf(opened.publishedText),
    },
    entries: [],
    custom: nextCustom,
    createdAt: now,
    createdBy: context.person.email,
    updatedAt: now,
  };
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
  const store = storeOf(context.drafts);
  const now = context.now().toISOString();
  await withWriteLock(
    context.repoDir,
    async () => {
      const opened = await openCustom(context, input.app, { change: true });
      if (input.version !== undefined && !isVersion(opened.stored, input.version)) {
        throw versionConflict(input.app, opened.stored, input.version, {
          action: "edit",
          readWith: "app.draft.get",
        });
      }
      const body = buildEditedBody(context, opened, input, now);
      if ((await store.update(input.app, opened.stored.version, body)) === undefined) {
        throw stale(input.app);
      }
    },
    { signal: context.signal },
  );
  return readCustomDraftView(context, input.app);
}

/** Reads the DraftView for a custom app draft, including capability diff, migrations, and checks. */
export async function readCustomDraftView(context: Context, id: string): Promise<DraftView> {
  const opened = await openCustom(context, id, { change: false });
  const draft = opened.stored.draft;
  if (draft?.custom === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  const evaluated = evaluateDraft(context, opened, draft, draft.custom);
  return toDraftView(context, opened, draft, draft.custom, evaluated);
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
  const storedDraft = opened.stored.draft;
  if (storedDraft?.custom === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  const evaluated = evaluateDraft(context, opened, storedDraft, storedDraft.custom);
  if (evaluated.app === undefined || evaluated.reviewed === undefined) {
    throw new CommandError(
      "invalid_input",
      `The draft of ${opened.app.title} is invalid: ${evaluated.problems.join(" ")}`,
    );
  }
  return {
    id,
    app: evaluated.app,
    draft: true,
    files: filterFiles(evaluated.files, paths),
    tables: evaluated.reviewed.review.tables,
    review: evaluated.reviewed.review,
    problems: evaluated.problems,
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
  const reviewed = reviewCustomApp({ app, files, publishedApp: app, publishedFiles: files });
  return {
    id,
    app,
    draft: false,
    files: filterFiles(files, paths),
    tables: reviewed.review.tables,
    review: reviewed.review,
    problems: [...reviewed.problems],
  };
}

function filterFiles(
  files: Readonly<Record<string, string>>,
  paths: readonly string[] | undefined,
): Record<string, string> {
  if (paths === undefined) {
    return { ...files };
  }
  const wanted = new Set(paths);
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (wanted.has(path)) {
      out[path] = content;
    }
  }
  return out;
}

/** Runs all static, capability, migration, and Cube checks on a custom app (published or draft). */
export async function checkCustomPackage(
  context: Context,
  id: string,
  draft = false,
): Promise<CustomCheckResult> {
  const pkg = await readCustomPackage(context, id, draft);
  const cube = await cubeProblems(context, pkg.app);
  const saved = draft ? await savedIn(context, pkg) : undefined;
  const problems = withSavedProblems([...pkg.problems, ...cube], saved);
  return { id, ok: problems.length === 0, draft, problems, review: withSaved(pkg.review, saved) };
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

interface PublishCustomOptions {
  readonly expected?: number | undefined;
  /** The saved checks the person accepts though they failed on live data or couldn't run. */
  readonly acknowledged?: readonly string[] | undefined;
}

/** The app the draft publishes. Throws while a check blocks it or waits for the person's word. */
async function publishableApp(
  context: Context,
  evaluated: EvaluatedDraft,
  acknowledged: readonly string[],
): Promise<App> {
  const cube = evaluated.app === undefined ? [] : await cubeProblems(context, evaluated.app);
  const saved = await savedIn(context, evaluated);
  const problems = withSavedProblems([...evaluated.problems, ...cube], saved);
  if (evaluated.app === undefined || problems.length > 0) {
    throw new CommandError("invalid_input", `The draft can't be published: ${problems.join(" ")}`);
  }
  mustAcknowledge(saved, acknowledged);
  return evaluated.app;
}

/** Publishes a custom app draft atomically as one git commit after running all checks. */
export async function publishCustomDraft(
  context: Context,
  id: string,
  { expected, acknowledged = [] }: PublishCustomOptions = {},
): Promise<PublishedApp> {
  const checked = await openCustom(context, id, { change: true });
  if (expected !== undefined && !isVersion(checked.stored, expected)) {
    throw versionConflict(id, checked.stored, expected, {
      action: "publish",
      readWith: "app.draft.get",
    });
  }
  const draft = checked.stored.draft;
  if (draft?.custom === undefined) {
    throw new CommandError("not_found", `${checked.app.title} has no draft.`);
  }
  const evaluated = evaluateDraft(context, checked, draft, draft.custom);
  if (evaluated.drift) {
    throw new CommandError(
      "conflict",
      `The published files of ${checked.app.title} changed outside this draft since it started. Discard or update the draft before publishing so those changes aren't overwritten.`,
    );
  }
  const app = await publishableApp(context, evaluated, acknowledged);
  const message = customPublishMessage(
    app.title,
    draft.custom.changes,
    checked.publishedText === undefined,
  );
  return commitCustomPublish(context, { id, app, draft, checked, evaluated, message });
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
    readonly evaluated: EvaluatedDraft;
    readonly message: string;
  },
): Promise<PublishedApp> {
  const { id, app, draft, checked, evaluated, message } = input;
  return withWriteLock(
    context.repoDir,
    async ({ gitRoot }) => {
      const opened = await openCustom(context, id, { change: true });
      if (!publishedUnchanged(opened, checked)) {
        throw publishConflict(id);
      }
      const sent = { hash: hashOf(evaluated.appYaml), entries: [] };
      const marked = await storeOf(context.drafts).update(id, opened.stored.version, {
        ...draft,
        sent,
      });
      if (marked === undefined) {
        throw publishConflict(id);
      }
      const changes = fileChangesForPublish(
        id,
        evaluated.appYaml,
        opened.publishedText,
        evaluated.files,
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
  await withWriteLock(
    context.repoDir,
    async () => {
      const opened = await openCustom(context, id, { change: true });
      if (expected !== undefined && !isVersion(opened.stored, expected)) {
        throw versionConflict(id, opened.stored, expected, {
          action: "discard",
          readWith: "app.draft.get",
        });
      }
      if (opened.stored.draft?.custom === undefined) {
        throw new CommandError("not_found", `${opened.app.title} has no draft.`);
      }
      if ((await storeOf(context.drafts).update(id, opened.stored.version, null)) === undefined) {
        throw stale(id);
      }
      await context.customState?.clearDraftScope(id);
    },
    { signal: context.signal },
  );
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
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(snapshotFiles)) {
    if (!path.startsWith("tables/")) {
      files[path] = content;
    }
  }
  for (const [name, schema] of Object.entries(tables)) {
    files[`tables/${name}.yaml`] = stringify(schema, { lineWidth: 100 });
  }
  return files;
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
  const restored = prepareRestoredPackage(context, id, commit, opened, snapshot);
  const now = context.now().toISOString();
  await withWriteLock(
    context.repoDir,
    async () => {
      const current = await openCustom(context, id, { change: true });
      if (expected !== undefined && !isVersion(current.stored, expected)) {
        throw versionConflict(id, current.stored, expected, {
          action: "edit",
          readWith: "app.draft.get",
        });
      }
      const existingChanges = current.stored.draft?.custom?.changes.length ?? 0;
      if (existingChanges > 0 && !replace) {
        throw new CommandError(
          "conflict",
          `The draft already has ${String(existingChanges)} changes. Restore with replace: true to discard them.`,
        );
      }
      const body = buildRestoredBody(context, id, commit, current, restored, now);
      if ((await storeOf(context.drafts).update(id, current.stored.version, body)) === undefined) {
        throw stale(id);
      }
    },
    { signal: context.signal },
  );
  return readCustomDraftView(context, id);
}

function buildRestoredBody(
  context: Context,
  id: string,
  commit: string,
  current: OpenedCustom,
  restored: {
    readonly appYaml: string;
    readonly files: Record<string, string>;
    readonly summary: string;
  },
  now: string,
): DraftBody {
  const nextCustom: CustomDraft = {
    appYaml: restored.appYaml,
    files: restored.files,
    baseFilesHash:
      current.publishedFiles === undefined ? null : customFilesHash(current.publishedFiles),
    changes: [
      {
        id: randomUUID(),
        by: context.person.email,
        at: now,
        summary: restored.summary,
        files: Object.keys(restored.files).toSorted(),
        commit,
      },
    ],
  };
  return {
    app: id,
    base: {
      text: current.publishedText ?? restored.appYaml,
      hash: current.publishedText === undefined ? null : hashOf(current.publishedText),
    },
    entries: [],
    custom: nextCustom,
    createdAt: current.stored.draft?.createdAt ?? now,
    createdBy: current.stored.draft?.createdBy ?? context.person.email,
    updatedAt: now,
  };
}
