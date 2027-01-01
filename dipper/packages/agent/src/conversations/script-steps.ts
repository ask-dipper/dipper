// What the chat does after a code run for the commands its script ran, as it would after each on its
// own (concept/sandbox.md): the app to open, the custom app drafts to preview, and what changed. It
// is a block of its own in the run's result, so a live run, a reloaded conversation and a script
// that failed part way all show the same.
import {
  commandDefinition,
  parsedJson,
  pathOf,
  ViewOpened,
  writesCustomDraft,
  type ChatStep,
  type ScriptCall,
} from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CustomAppPreview } from "../browser.ts";
import { editedApp } from "../content/command-names.ts";
import { fits, resultIn } from "../content/blocks.ts";

const Opened = Type.Omit(ViewOpened, ["url"]);
type Opened = Static<typeof Opened>;

const ScriptSteps = Type.Object({
  /** The commands that changed something, each once. A page showing what one changed reads again. */
  changed: Type.Array(Type.String()),
  /** The apps whose drafts it changed, for the guidance people saved about them. */
  edited: Type.Optional(Type.Array(Type.String())),
  /** The last app it created, which the chat opens. */
  opened: Type.Optional(Opened),
  /** The custom app drafts it wrote, each as its last edit left it. */
  customPreviews: Type.Optional(Type.Array(CustomAppPreview)),
});
type ScriptSteps = Static<typeof ScriptSteps>;

const Block = Type.Object({ chat: ScriptSteps });

/** What a new draft result says of the new app: its id, and its title in the draft. */
const Created = Type.Object({
  id: Type.String(),
  app: Type.Union([Type.Object({ title: Type.String() }), Type.Null()]),
});

/**
 * The page of the app a successful app creation or copy call made, so the person sees its draft without
 * looking for it (concept/chat.md#three-kinds-of-agent-action). Opening it publishes nothing.
 */
function createdIn(blocks: readonly string[]): Opened | undefined {
  const created = resultIn(blocks, fits(Created))?.result;
  if (created === undefined) {
    return undefined;
  }
  const { id, app } = created;
  return { title: app?.title ?? id, path: pathOf({ page: "app", app: id }), app: id };
}

/** The page a result names. The link is for the CLI and the external MCP: the chat takes the path. */
function viewIn(blocks: readonly string[]): Opened | undefined {
  const opened = resultIn(blocks, fits(ViewOpened))?.result;
  if (opened === undefined) {
    return undefined;
  }
  const { title, path, app, inputs } = opened;
  return {
    title,
    path,
    ...(app === undefined ? {} : { app }),
    ...(inputs === undefined ? {} : { inputs }),
  };
}

type Opens = (blocks: readonly string[]) => Opened | undefined;

/** The commands whose result the chat opens. */
const OPENS: Readonly<Partial<Record<ChatStep, Opens>>> = {
  "view.open": viewIn,
  // A new custom app shows as a preview beside the chat, which stays where it is.
  "app.create": (blocks) =>
    newCustomIn(blocks) === undefined ? (viewIn(blocks) ?? createdIn(blocks)) : undefined,
  "app.copy": createdIn,
};
const opens = new Map<string, Opens>(Object.entries(OPENS));

/** The page a successful call takes the person to, if any. */
export const openedBy = (tool: string, blocks: readonly string[]): Opened | undefined =>
  opens.get(tool)?.(blocks);

const CustomDraftResult = Type.Object({
  id: Type.String(),
  version: Type.Integer({ minimum: 0 }),
  published: Type.Boolean(),
  path: Type.String(),
  app: Type.Union([
    Type.Object({
      title: Type.String(),
      custom: Type.Optional(
        Type.Object({
          capabilities: Type.Object({ tables: Type.Optional(Type.Array(Type.String())) }),
        }),
      ),
    }),
    Type.Null(),
  ]),
});

/** The draft a new custom app starts as, to preview the same way. Nothing for another kind. */
export const newCustomIn = (blocks: readonly string[]): CustomAppPreview | undefined =>
  resultIn(blocks, fits(CustomDraftResult))?.result.app?.custom === undefined
    ? undefined
    : customPreviewIn(blocks);

/** The custom app draft a write to one returned, to preview beside the chat. */
export function customPreviewIn(blocks: readonly string[]): CustomAppPreview | undefined {
  const found = resultIn(blocks, fits(CustomDraftResult));
  if (found === undefined) {
    return undefined;
  }
  const { id, version, published, path, app } = found.result;
  const tables = app?.custom?.capabilities.tables ?? [];
  return {
    app: id,
    title: app?.title ?? id,
    version,
    published,
    path,
    ...(tables.length === 0 ? {} : { keepsRecords: true }),
  };
}

/** The commands a script ran that change something, and the apps they edited. */
function changesOf(calls: readonly ScriptCall[]) {
  const writes = calls.filter(({ command }) => commandDefinition(command)?.effects === "write");
  const apps = calls.flatMap(({ command, input }) => editedApp(command, input) ?? []);
  return {
    changed: [...new Set(writes.map(({ command }) => command))],
    edited: [...new Set(apps)],
  };
}

/** The block for the commands a script ran, or undefined when the chat does nothing after them. */
export function scriptBlock(calls: readonly ScriptCall[]): string | undefined {
  const previews = new Map<string, CustomAppPreview>();
  let opened: Opened | undefined;
  for (const { command, result } of calls) {
    const blocks = [JSON.stringify({ result })];
    opened = openedBy(command, blocks) ?? opened;
    const preview = writesCustomDraft(command, result) ? customPreviewIn(blocks) : undefined;
    if (preview !== undefined) {
      previews.set(preview.app, preview);
    }
  }
  const { changed, edited } = changesOf(calls);
  if (changed.length === 0) {
    return undefined;
  }
  const chat: ScriptSteps = {
    changed,
    ...(edited.length === 0 ? {} : { edited }),
    ...(opened === undefined ? {} : { opened }),
    ...(previews.size === 0 ? {} : { customPreviews: [...previews.values()] }),
  };
  return JSON.stringify({ chat });
}

/**
 * What a code run's result says the chat does after it. One whose listed changes ran unasked has a
 * second block, for those. A script can't write this: what it prints
 * and answers stays inside its result's own block.
 */
export function scriptSteps(blocks: readonly string[]): ScriptSteps | undefined {
  const found = blocks.flatMap((block) => {
    const value = block.startsWith('{"chat":') ? parsedJson(block) : undefined;
    return Value.Check(Block, value) ? [value.chat] : [];
  });
  const [only, ...more] = found;
  if (only === undefined || more.length === 0) {
    return only;
  }
  const opened = found.findLast((each) => each.opened !== undefined)?.opened;
  return {
    changed: [...new Set(found.flatMap(({ changed }) => changed))],
    edited: [...new Set(found.flatMap(({ edited = [] }) => edited))],
    ...(opened === undefined ? {} : { opened }),
    customPreviews: found.flatMap(({ customPreviews = [] }) => customPreviews),
  };
}
