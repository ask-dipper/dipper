// A draft of one model file's text, as cube.edit keeps a cube's file and cube.view.edit a view's
// (concept/metrics.md#changing-the-model): how replacements change the one shared draft by the
// version read, and how its preview and publish check it. Each kind brings how its file is found,
// planned, and checked by Cube.
import type { TSchema } from "typebox";
import type { Context } from "../command.ts";
import type { DraftStep, LoadPart } from "../drafts/kind.ts";
import { namedVersion } from "../drafts/kind.ts";
import type { Replacement } from "../drafts/replacement.ts";
import { storeOf } from "../drafts/store.ts";
import { mustBeReadVersion, replaced } from "../drafts/text-edit.ts";
import { readDraft, saveDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { publishSteps, type ModelPublishing } from "./publish.ts";
import { identityWarnings } from "./subject-ids.ts";

/** What every file draft stores beside the name it is kept by. */
export interface FileDraft {
  readonly title: string;
  readonly file: string;
  readonly text: string;
  readonly base: string;
}

/** What a planned file draft tells its author, and what a publish writes. */
export interface FilePlan {
  readonly name: string;
  readonly file: string;
  /** The file as it is published. */
  readonly before: string;
  readonly text: string;
  /** The published file, and whatever else the draft was checked against. */
  readonly checkedInputs: string;
  /** What the draft changes, one sentence for each kind of change. */
  readonly changes: string[];
  /** What uses each member or view the draft changes. */
  readonly uses: string[];
  /** What the person should know before publishing, which Dipper doesn't block. */
  readonly warnings: string[];
}

/** One kind of file draft. */
export interface FileEdits<D extends FileDraft, P extends FilePlan> {
  readonly drafts: Drafts<D>;
  /** The command that returns the file's text, which a refusal names. */
  readonly readCommand: string;
  /** A new draft, which holds the published file as it is. */
  readonly start: (context: Context, name: string) => Promise<D>;
  /** Throws when the published file changed after the draft started. */
  readonly live: (context: Context, draft: D) => Promise<unknown>;
  /** What the draft changes. Throws when it can't be published. */
  readonly plan: (context: Context, draft: D) => Promise<P>;
  /** Has Cube run what the draft changes. Throws when it can't. */
  readonly check: (context: Context, plan: P) => Promise<void>;
  /** What the preview shows beside what the draft tells, such as the numbers it moves. */
  readonly previewed?: (context: Context, plan: P) => Promise<Record<string, unknown>>;
}

const toldOf = ({ name, file, before, text, changes, uses, warnings }: FilePlan) => ({
  name,
  file,
  changes,
  uses,
  warnings: [...warnings, ...identityWarnings(file, before, text)],
});

/** The open draft of the file, as the kind's get command shows it beside the published text. */
export async function openDraftOf<D extends FileDraft>(
  drafts: Drafts<D>,
  context: Context,
  name: string,
): Promise<{ text: string; version: number; by: string; at: string } | undefined> {
  const { version, draft } = await storeOf(drafts.store(context)).get(name);
  return draft && { text: draft.definition.text, version, by: draft.by, at: draft.at };
}

interface Edit {
  readonly name: string;
  readonly edits: readonly Replacement[];
  /** The draft's version as the caller read it. Left out to start a draft. */
  readonly version: number | undefined;
}

/** Makes the replacements in the draft, or in the published file to start one, and saves it. */
export async function editFileDraft<D extends FileDraft, P extends FilePlan>(
  kind: FileEdits<D, P>,
  context: Context,
  { name, edits, version }: Edit,
): Promise<ReturnType<typeof toldOf> & { version: number }> {
  const { drafts, readCommand } = kind;
  const stored = await storeOf(drafts.store(context)).get(name);
  const start = stored.draft?.definition ?? (await kind.start(context, name));
  const expected = mustBeReadVersion(stored, version, { name, readCommand });
  // A draft the file changed under is told so, whatever the replacements are.
  await kind.live(context, start);
  const definition = { ...start, text: replaced(start.text, edits, { readCommand }) };
  // Before the save: a failure after it would keep a draft whose version the caller never learns.
  const told = toldOf(await kind.plan(context, definition));
  const saved = await saveDraft(drafts, context, { definition, expected });
  return { ...told, version: saved };
}

interface Steps {
  /** What the preview returns: what the draft tells, its version, and the file now and as drafted. */
  readonly Previewed: TSchema;
  readonly Told: TSchema;
  /** The commit's message for a draft kept by this name. */
  readonly message: (name: string) => string;
}

/** What draft.preview and draft.publish run for the kind. */
export function fileEditSteps<D extends FileDraft, P extends FilePlan>(
  kind: FileEdits<D, P>,
  { Previewed, Told, message }: Steps,
): { preview: DraftStep; publish: DraftStep; together: LoadPart } {
  const { drafts, plan, check } = kind;
  const publishing: ModelPublishing<D, P, ReturnType<typeof toldOf>> = {
    drafts,
    // The draft holds the whole file, so another draft's change to the file would be lost.
    plan: async (context, definition) => {
      if (context.modelEdits?.has(definition.file) === true) {
        throw new CommandError(
          "conflict",
          `Another draft here changes ${definition.file} too, and ${drafts.noun} holds the whole file. Publish ${drafts.nameOf(definition)} on its own.`,
        );
      }
      return plan(context, definition);
    },
    first: check,
    check: () => undefined,
    commit: (_, planned, definition) => ({
      message: message(drafts.nameOf(definition)),
      result: toldOf(planned),
    }),
  };
  return {
    preview: {
      output: Previewed,
      run: async ({ name }, context) => {
        const kept = await readDraft(drafts, context, name);
        const planned = await plan(context, kept.definition);
        await check(context, planned);
        const shown = await kind.previewed?.(context, planned);
        const { file, before, text } = planned;
        // Last, so what the draft moves is read before two copies of a long file.
        const files = [{ file, before, text }];
        return { ...toldOf(planned), ...shown, version: kept.version, files };
      },
    },
    ...publishSteps(Told, publishing, namedVersion),
  };
}
