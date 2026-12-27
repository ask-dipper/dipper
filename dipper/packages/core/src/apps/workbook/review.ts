import type { App, Workbook, WorkbookReview } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { changeRepoFile } from "../../model/change-repo.ts";
import { mustBeAt, type Stored } from "../../drafts/store.ts";
import { CommandError } from "../../errors.ts";
import { withWriteLock } from "../../repo/lock.ts";
import type { PublishedApp } from "../drafts/draft.ts";
import type { DraftBody, DraftView } from "../drafts/schema.ts";
import { editYaml } from "../edit.ts";
import { appFile, openApp } from "../files.ts";
import { linkOpenedApp } from "../subjects.ts";
import { appCan, mustEdit } from "../permissions.ts";
import { workbookProblems } from "../workbook.ts";
import { assess, evaluate } from "./dependencies.ts";
import { consumers, materialize } from "./links.ts";
import { editState, update, type State } from "./state.ts";
import { hashOf } from "../../drafts/text-edit.ts";

async function formattedReview(data: WorkbookReview, before: Workbook, after: Workbook) {
  if (!data.changes.length) {
    return data;
  }
  const { numfmt } = await import("@univerjs/core");
  function shown(book: Workbook, sheet: string, at: string, value: unknown) {
    const pattern = book.sheets.find((s) => s.name === sheet)?.cells[at]?.format;
    if (typeof value !== "number" || pattern === undefined || !numfmt.isValidFormat(pattern)) {
      return undefined;
    }
    return numfmt.format(pattern, value).trim() || undefined;
  }
  const changes = data.changes.map((change) => {
    const { sheet, address } = change;
    const from = shown(before, sheet, address, change.before);
    const to = shown(after, sheet, address, change.after);
    // If a format rounds the change away, keep the differing raw values visible.
    if (from === to) {
      return change;
    }
    return {
      ...change,
      ...(from === undefined ? {} : { shownBefore: from }),
      ...(to === undefined ? {} : { shownAfter: to }),
    };
  });
  return { ...data, changes };
}

async function review(context: Context, state: State): Promise<DraftView> {
  const { app, published, working, draft, version } = state;
  if (!draft?.workbook) {
    throw new CommandError("not_found", `${app.title} has no draft.`);
  }
  const links = await consumers(context, app.id);
  const first = await evaluate(context, await materialize(context, app.id, published));
  const last = await evaluate(context, await materialize(context, app.id, working));
  const { review: changes, outputs } = assess(first, last, links).details();
  return {
    id: app.id,
    version,
    published: true,
    app: { ...app, workbook: last.book },
    can: appCan(app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: draft.workbook.changes,
    changed: [],
    drift: false,
    problems: [...workbookProblems({ ...app, workbook: working }), ...last.result.errors],
    review: await formattedReview(changes, published, working),
    outputs,
  };
}

export async function readWorkbookDraft(context: Context, id: string): Promise<DraftView> {
  return review(context, await editState(context, id));
}

export async function publishWorkbook(
  context: Context,
  id: string,
  expected: number | undefined,
): Promise<PublishedApp> {
  let marked = 0;
  let published: App | undefined;
  let warning: string | undefined;
  const result = await changeRepoFile(
    context,
    appFile(id),
    async (before) => {
      const state = await editState(context, id);
      const current = { version: state.version, draft: state.draft?.workbook };
      mustBeAt(id, current, expected, { action: "publish", readWith: "app.draft.get" });
      if (before === undefined || !state.draft?.workbook) {
        throw new CommandError("not_found", `${state.app.title} has no draft.`);
      }
      const view = await review(context, state);
      if (view.problems.length) {
        throw new CommandError(
          "invalid_input",
          `Fix the spreadsheet before publishing. ${view.problems.slice(0, 5).join(", ")}`,
        );
      }
      const workbook = { ...state.working, revision: state.published.revision + 1 };
      const text = editYaml(before, [{ key: "workbook", value: workbook }]);
      const message = `Publish "${state.app.title}" · ${view.changes
        .map((line) => line.summary)
        .slice(-4)
        .join(", ")}`;
      const sent = { hash: hashOf(text), entries: [] };
      marked = await update(context, id, state.version, { ...state.draft, sent });
      published = { ...state.app, workbook };
      return { text, message, result: { app: published, message } };
    },
    async () => {
      if (published !== undefined) {
        await linkOpenedApp(context, published, "published");
      }
      try {
        await update(context, id, marked, null);
      } catch (error) {
        if (!(error instanceof Error)) {
          throw error;
        }
        warning = "Published, but the draft could not be cleared. Reopen the spreadsheet.";
      }
    },
  );
  return warning !== undefined ? { ...result, warning } : result;
}

function assertDiscardable(
  id: string,
  app: App,
  stored: Stored<DraftBody> | undefined,
  expected: number | undefined,
): number {
  if (app.workbook === undefined) {
    throw new CommandError("invalid_input", "Choose a spreadsheet app.");
  }
  const version = stored?.version ?? 0;
  const draft = stored?.draft?.workbook;
  mustBeAt(id, { version, draft }, expected, { action: "discard", readWith: "app.draft.get" });
  if (draft === undefined) {
    throw new CommandError("not_found", `${app.title} has no draft.`);
  }
  return version;
}

export async function discardWorkbook(
  context: Context,
  id: string,
  expected: number | undefined,
): Promise<void> {
  await withWriteLock(
    context.repoDir,
    async () => {
      const app = await openApp(context, id);
      mustEdit(app, context.person);
      const version = assertDiscardable(id, app, await context.drafts?.get(id), expected);
      await context.beforeEffect?.();
      await update(context, id, version, null);
    },
    { signal: context.signal },
  );
}
