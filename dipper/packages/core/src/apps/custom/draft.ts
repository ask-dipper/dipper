// Custom app lifecycle (concept/custom-apps.md): creating, editing, inspecting, checking,
// reviewing, publishing (one atomic git commit), discarding, and data-preserving code restore.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  mergePreservedTables,
  type App,
  type CustomSavedChecks,
  type CustomReview,
  type Dataset,
} from "@dipper/contracts";
import { stringify } from "yaml";
import { hasRole } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { isVersion, mustBeAt, stale, storeOf, type Stored } from "../../drafts/store.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { CommandError } from "../../errors.ts";
import { applyRepoChanges, type FileChange } from "../../repo/change.ts";
import { repoText } from "../../repo/files.ts";
import { withWriteLock } from "../../repo/lock.ts";
import { setValues } from "../../repo/yaml-edit.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";
import { draftBase, publishConflict, type PublishedApp } from "../drafts/draft.ts";
import { withCubeProblems } from "../drafts/cube-problems.ts";
import { appIn, formatted, SETTINGS, withLiveSettings, withSettings } from "../drafts/replay.ts";
import {
  publishMarker,
  releaseDraft,
  withDraftRecovery,
  type DraftOpenOptions,
} from "../drafts/publication.ts";
import type { CustomDraft, DiscardedRecords, DraftBody, DraftView } from "../drafts/schema.ts";
import { appFile, checkedFile, openApp } from "../files.ts";
import { restoreCommit } from "../subject-history.ts";
import { firstPublication, linkOpenedApp } from "../subjects.ts";
import { appCan, mustRestore, ownsPrivateDraft } from "../permissions.ts";
import { packageChecks } from "./package-checks.ts";
import { parseTablesIn, reviewCustomApp } from "./check.ts";
import { editedFiles } from "./edit-files.ts";
import {
  customFilesHash,
  customTreeAt,
  readCustomFiles,
  type CustomTreeSnapshot,
} from "./files.ts";
import type { CreateCustomInput, EditCustomInput } from "./input.ts";
import { mustAcknowledge, savedChecks, withSavedProblems } from "./saved-checks.ts";
import type { CustomCheckResult, CustomPackageView } from "./schema.ts";
import {
  discardedRecords,
  draftRecords,
  recordsToDiscard,
  tablesToCopy,
  withRecords,
  type RecordsChoice,
} from "./draft-records.ts";
import { starterPackage } from "./starter.ts";

type StoredDraft = Stored<DraftBody>;

interface OpenedCustom {
  readonly app: App;
  readonly publishedText: string | undefined;
  readonly publishedFiles: Record<string, string> | undefined;
  readonly stored: StoredDraft;
}

async function openCustom(
  context: Context,
  id: string,
  { change, held }: DraftOpenOptions,
): Promise<OpenedCustom> {
  return withDraftRecovery(context, id, async () => readCustomDraft(context, id, change), held);
}

async function readCustomDraft(
  context: Context,
  id: string,
  change: boolean,
): Promise<OpenedCustom> {
  const {
    app,
    text: publishedText,
    stored,
  } = await draftBase(context, id, change, (draft) => {
    const base = draft?.custom?.appYaml ?? draft?.base.text;
    const drafted = base === undefined ? undefined : appIn(formatted(base), context.weekStart);
    if (drafted === undefined || draft?.base.hash === null) {
      return drafted;
    }
    // The published file was deleted by hand. The draft's copy of who it was shared with may be out
    // of date, so only the owner and admins still open it.
    const { access: _access, ...unshared } = drafted;
    return unshared;
  });
  if (app.custom === undefined) {
    throw new CommandError("invalid_input", `${app.title} is not a custom app.`);
  }
  const publishedFiles =
    publishedText === undefined ? undefined : await readCustomFiles(context.repoDir, id);
  return { app, publishedText, publishedFiles, stored };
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
  const { doc, drift } = withLiveSettings(draft, formatted(custom.appYaml), opened.publishedText);
  const filesDrift =
    opened.publishedFiles !== undefined &&
    custom.baseFilesHash !== null &&
    customFilesHash(opened.publishedFiles) !== custom.baseFilesHash;
  return { appYaml: doc.toString(), drift: drift || filesDrift };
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
  const checked = checkedFile(draft.app, merged.appYaml, context.weekStart);
  if (!checked.ok || checked.app.custom === undefined) {
    return {
      ...merged,
      problems: checked.ok ? ["Custom app manifest is invalid."] : [...checked.problems],
    };
  }
  const { app } = checked;
  const reviewed = reviewCustomApp({
    app,
    files: custom.files,
    publishedApp: opened.publishedText === undefined ? undefined : opened.app,
    publishedFiles: opened.publishedFiles,
  });
  return { ...merged, app, ...reviewed };
}

const withSaved = (review: CustomReview, saved: CustomSavedChecks | undefined): CustomReview =>
  saved === undefined ? review : { ...review, saved };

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
 * Sets a discarded draft's records aside and clears its preferences. When that fails the draft comes
 * back, so its records never wait for whoever next uses the ID.
 */
async function keepDiscarded(
  context: Context,
  { app, publishedText, stored }: OpenedCustom,
  version: number,
): Promise<DiscardedRecords | undefined> {
  if (context.customState === undefined) {
    return undefined;
  }
  const published = publishedText !== undefined;
  const now = context.now();
  try {
    const { kept } = await context.customState.settleDraft({
      appId: app.id,
      copy: [],
      at: now.toISOString(),
      // No app is left to say who may see them.
      keptFor: published ? undefined : (app.owner ?? context.person.email),
    });
    return discardedRecords(kept, now, published);
  } catch (error) {
    await storeOf(context.drafts).update(app.id, version, stored.draft ?? null);
    throw error;
  }
}

/**
 * Replaces a custom app's draft, or discards it when `next` returns null. The version is checked
 * under the repo write lock, before `next` runs. Returns the records a discard kept.
 */
async function changeCustomDraft(
  context: Context,
  id: string,
  expected: number | undefined,
  action: "edit" | "discard",
  next: (opened: OpenedCustom) => DraftBody | null | Promise<DraftBody>,
): Promise<DiscardedRecords | undefined> {
  return withWriteLock(
    context.repoDir,
    async (held) => {
      const opened = await openCustom(context, id, { change: true, held });
      const { stored } = opened;
      mustBeAt(id, stored, expected, { action, readWith: "app.draft.get" });
      const body = await next(opened);
      if (opened.publishedText !== undefined || !ownsPrivateDraft(opened.app, context.person)) {
        await context.beforeEffect?.();
      }
      const version = await storeOf(context.drafts).update(id, stored.version, body);
      if (version === undefined) {
        throw stale(id);
      }
      return body === null ? keepDiscarded(context, opened, version) : undefined;
    },
    { signal: context.signal },
  );
}

/** Starts a new private custom app draft under the repo write lock. */
export async function createCustomAppDraft(
  context: Context,
  input: CreateCustomInput,
): Promise<DraftView> {
  const store = storeOf(context.drafts);
  const { appYaml, files } = starterPackage(input, context.person.email);
  const parsed = checkedFile(input.app, appYaml, context.weekStart);
  if (!parsed.ok) {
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
    const changes = new Map<string, Dataset | undefined>();
    for (const [name, dataset] of Object.entries(patch.datasets)) {
      changes.set(`datasets.${name}`, dataset ?? undefined);
    }
    setValues(doc, changes);
  }
  return doc.toString();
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
  const checked = checkedFile(input.app, nextYaml, context.weekStart);
  if (!checked.ok) {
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
    files: editedFiles(baseCustom.files, input, "app"),
    changes: [
      ...baseCustom.changes,
      receipt(context, now, defaultEditSummary(input, touched), touched),
    ],
  };
  if (!existingDraft) {
    return newBody(context, input.app, now, nextCustom, { published: opened.publishedText });
  }
  const { sent: _sent, ...prior } = existingDraft;
  return { ...prior, custom: nextCustom, updatedAt: now };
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
  const saved = app === undefined ? undefined : await savedChecks(context, app, custom.files);
  const published = opened.publishedText !== undefined;
  const records = app === undefined ? undefined : await draftRecords(context, app, !published);
  const discard = await recordsToDiscard(context, id, published);
  return withCubeProblems(context, {
    id: draft.app,
    version: opened.stored.version,
    published,
    app: app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: custom.changes.map(({ files: _files, ...change }) => change),
    ...(review === undefined
      ? {}
      : { customReview: withRecords(withSaved(review, saved), records) }),
    changed: [],
    drift,
    problems: withSavedProblems(problems, saved),
    ...(discard === undefined ? {} : { discard }),
  });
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

/**
 * Runs all static, capability, migration, and Cube checks on a custom app (published or draft),
 * then compiles it where this process can.
 */
export async function checkCustomPackage(
  context: Context,
  id: string,
  draft = false,
): Promise<CustomCheckResult> {
  const pkg = await readCustomPackage(context, id, draft);
  const { problems, saved, ...compiled } = await packageChecks(context, pkg, draft);
  const records = draft
    ? await draftRecords(
        context,
        pkg.app,
        (await repoText(context.repoDir, appFile(id))) === undefined,
      )
    : undefined;
  return {
    id,
    ok: problems.length === 0,
    draft,
    problems,
    ...compiled,
    review: withRecords(withSaved(pkg.review, saved), records),
  };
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

/** The app the draft publishes. Throws while a check blocks it or waits for the person's word. */
async function publishableApp(
  context: Context,
  evaluated: EvaluatedDraft & Pick<CustomDraft, "files">,
  acknowledged: readonly string[],
): Promise<App> {
  const { problems, saved } = await packageChecks(context, evaluated, true);
  if (evaluated.app === undefined || problems.length > 0) {
    throw new CommandError("invalid_input", `The draft can't be published: ${problems.join(" ")}`);
  }
  mustAcknowledge(saved, acknowledged);
  return evaluated.app;
}

interface PublishChoices {
  /** Saved checks the person accepts though they failed on live data or couldn't run. */
  readonly acknowledge?: readonly string[] | undefined;
  /** What happens to the records entered in the draft. */
  readonly records?: RecordsChoice | undefined;
}

/** Publishes a custom app draft atomically as one git commit after running all checks. */
export async function publishCustomDraft(
  context: Context,
  id: string,
  expected: number | undefined,
  { acknowledge = [], records }: PublishChoices = {},
): Promise<PublishedApp> {
  const checked = await openCustom(context, id, { change: true });
  mustBeAt(id, checked.stored, expected, { action: "publish", readWith: "app.draft.get" });
  const { draft, custom } = customDraftIn(checked);
  const evaluated = evaluateDraft(context, checked, draft, custom);
  if (evaluated.drift) {
    throw new CommandError(
      "conflict",
      `The published files of ${checked.app.title} changed outside this draft since it started. Discard or update the draft before publishing so those changes aren't overwritten.`,
    );
  }
  const app = await publishableApp(context, { ...evaluated, files: custom.files }, acknowledge);
  const firstPublish = checked.publishedText === undefined;
  const message = customPublishMessage(app.title, custom.changes, firstPublish);
  return commitCustomPublish(context, {
    id,
    app,
    draft,
    checked,
    appYaml: evaluated.appYaml,
    files: custom.files,
    copyRecords: tablesToCopy(app, firstPublish, records),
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
    readonly copyRecords: readonly string[];
    readonly message: string;
  },
): Promise<PublishedApp> {
  const { id, app, checked, appYaml, files, copyRecords, message } = input;
  // The marker says where the records go, so an editor who finishes an interrupted publish agrees.
  const draft: DraftBody = {
    ...input.draft,
    sent: { ...publishMarker(input.draft, appYaml), copyRecords: [...copyRecords] },
  };
  return withWriteLock(
    context.repoDir,
    async (held) => {
      const opened = await openCustom(context, id, { change: true, held });
      if (!publishedUnchanged(opened, checked)) {
        throw publishConflict(id);
      }
      const store = storeOf(context.drafts);
      const marked = await store.update(id, opened.stored.version, draft);
      if (marked === undefined) {
        throw publishConflict(id);
      }
      const changes = [
        ...(await firstPublication(context, id, opened.publishedText)),
        ...fileChangesForPublish(id, appYaml, opened.publishedText, files, opened.publishedFiles),
      ];
      if (changes.length > 0) {
        await applyRepoChanges(context, changes, message, held.gitRoot, false);
      }
      await linkOpenedApp(context, app, "published");
      return { app, message, ...(await releaseDraft(context, draft, marked)) };
    },
    { signal: context.signal },
  );
}

/**
 * Discards a custom app draft, keeping any published files untouched, and its records for a while
 * so a person can restore them.
 */
export async function discardCustomDraft(
  context: Context,
  id: string,
  expected?: number,
): Promise<DiscardedRecords | undefined> {
  return changeCustomDraft(context, id, expected, "discard", (opened) => {
    customDraftIn(opened);
    return null;
  });
}

function tablesToRestore(files: Readonly<Record<string, string>>, version: string) {
  const { tables, problems } = parseTablesIn(files);
  if (problems.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Cannot restore the app safely. Check the table definitions in ${version}: ${problems.join(" ")}`,
    );
  }
  return tables;
}

function buildRestoredFiles(
  snapshotFiles: Readonly<Record<string, string>>,
  tables: Readonly<Record<string, unknown>>,
): Record<string, string> {
  return Object.fromEntries([
    ...Object.entries(snapshotFiles).filter(([path]) => !path.startsWith("tables/")),
    ...Object.entries(tables).map(([name, schema]): [string, string] => [
      `tables/${name}.yaml`,
      stringify(schema, { ...WRITTEN_OUT, lineWidth: 100 }),
    ]),
  ]);
}

function prepareRestoredPackage(
  context: Context,
  id: string,
  commit: string,
  opened: OpenedCustom,
  snapshot: CustomTreeSnapshot,
): { readonly appYaml: string; readonly files: Record<string, string>; readonly summary: string } {
  mustRestore(opened.app, snapshot.appYaml, context.person);
  const short = commit.slice(0, 7);
  const merged = mergePreservedTables(
    tablesToRestore(opened.publishedFiles ?? {}, "the published app"),
    tablesToRestore(snapshot.files, `version ${short}`),
  );
  if (!merged.ok) {
    throw new CommandError(
      "invalid_input",
      `Cannot restore ${short} safely: ${merged.problems.join(" ")}`,
    );
  }
  const appYaml = withSettings(
    formatted(snapshot.appYaml),
    formatted(opened.publishedText ?? snapshot.appYaml),
    SETTINGS,
  ).toString();
  const checked = checkedFile(id, appYaml, context.weekStart);
  if (!checked.ok || checked.app.custom === undefined) {
    throw new CommandError("invalid_input", "That version of the custom app no longer checks.");
  }
  const files = buildRestoredFiles(snapshot.files, merged.tables);
  const preservedCount = merged.preservedTables.length + merged.preservedColumns.length;
  const summary =
    preservedCount > 0
      ? `restore code from ${short} (preserving stored table schemas)`
      : `restore the version from ${short}`;
  return { appYaml, files, summary };
}

/**
 * Restores an earlier published code version of a custom app into its shared draft while
 * preserving live table schemas so stored operational data is never lost (concept/custom-apps.md).
 */
export async function restoreCustomVersion(
  context: Context,
  id: string,
  requested: string,
  replace: boolean,
  expected?: number,
): Promise<DraftView> {
  await openCustom(context, id, { change: true });
  const now = context.now().toISOString();
  await changeCustomDraft(context, id, expected, "edit", async (current) => {
    if (current.publishedText === undefined) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
    const commit = await restoreCommit(context, current.app, requested);
    const snapshot = await customTreeAt(context.repoDir, id, commit);
    if (snapshot === undefined) {
      throw new CommandError("not_found", `The app ${id} has no version at ${commit}.`);
    }
    const prior = current.stored.draft;
    const existingChanges = prior?.custom?.changes.length ?? 0;
    if (existingChanges > 0 && !replace) {
      throw new CommandError(
        "conflict",
        `The draft already has ${String(existingChanges)} changes. Restore with replace: true to discard them.`,
      );
    }
    const { appYaml, files, summary } = prepareRestoredPackage(
      context,
      id,
      commit,
      current,
      snapshot,
    );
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
