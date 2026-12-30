// term.list, term.preview, term.publish, and term.remove (concept/metrics.md#terms). Editors change
// terms with no approval, like events, since a term changes no number. Each change commits like
// a publish.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { parseAccess, type Access } from "../access/access.ts";
import { checkDelivery } from "../access/audience.ts";
import { readAccessFile } from "../access/file.ts";
import type { Delivery } from "../schema/document.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { Term, TermId, TermInput, TermRevision } from "../terms/term.ts";
import { printTerm } from "../terms/edit.ts";
import {
  clashesWithCubeModel,
  isRestricted,
  revisionOf,
  savedTerm,
  sharedNames,
  termFile,
  termsApart,
  termsFor,
} from "../terms/file.ts";
import { definitionsOf } from "../cube/definitions.ts";
import { risksReplacingContacts } from "../surface.ts";

const termText = (term: Omit<Term, "id">): string =>
  [term.title, ...(term.topics ?? []), ...(term.aliases ?? []), term.description].join("\n");

export const termList = defineCommand({
  name: "term.list",
  description:
    "Lists the terms you can read, sorted by id: words the brand uses that have no data in Dipper yet. Asked about one, tell the person it isn't tracked yet instead of answering from a similar metric.",
  input: NOTHING,
  output: Type.Array(Term),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({ result: await termsFor(context) }),
});

export const termPreview = defineCommand({
  name: "term.preview",
  description:
    "Checks a term and returns it beside the term with its id it would change, without saving it. Warns when one of its names is a metric's or dimension's: a word with data is that metric, not a term. Show it to the person before publishing.",
  input: TermInput,
  output: Type.Object({
    term: Term,
    replaces: Type.Union([Term, Type.Null()], {
      description: "The term with the same id that publishing would change, or null for a new one.",
    }),
    warnings: Type.Array(Type.String()),
  }),
  effects: "read",
  role: "editor",
  mcp: "developer",
  run: async (term, context) => {
    const before = await repoText(context.repoDir, termFile(term.id));
    const { saved: next, replaces } = await place(context, before, term);
    // Nothing is saved yet, so it has no revision to name.
    const { revision: _revision, ...saved } = next;
    return { result: { term: saved, replaces, warnings: await clashes(context, saved) } };
  },
});

export const termPublish = defineCommand({
  name: "term.publish",
  description:
    "Adds the term, or changes the one with its id, in its own Markdown file, and commits the change as the person. To change a term, give the revision from term.list. Who may read it stays as it was unless you give audience. Check it with term.preview first.",
  input: TermInput,
  output: Term,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (term, context) => ({
    result: await changeRepoFile(context, termFile(term.id), async (before) => {
      const { text, saved, replaces } = await place(context, before, term);
      if (
        replaces !== null &&
        risksReplacingContacts(context.surface, termText(replaces), termText(saved))
      ) {
        throw new CommandError(
          "conflict",
          "Placeholders could replace contact details in the term. If you can see those details, read the full term with term.list and edit that copy. Otherwise, edit the term from the web app or CLI.",
        );
      }
      checkRevision(before, term.revision);
      const verb = replaces === null ? "Add" : "Change";
      return { text, message: `${verb} ${nameFor(saved, replaces)}`, result: saved };
    }),
  }),
});

export const termRemove = defineCommand({
  name: "term.remove",
  description:
    "Removes the term with this id and its file, and commits the change as the person. Give the revision from term.list. Remove a term once its data has arrived and its words are on the metric or dimension.",
  input: Type.Object(
    { id: TermId, revision: Type.Optional(TermRevision) },
    { additionalProperties: false },
  ),
  output: Term,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id, revision }, context) => ({
    result: await changeRepoFile(context, termFile(id), async (before) => {
      const removed = (await termsFor(context)).find((term) => term.id === id);
      if (removed === undefined) {
        throw new CommandError("not_found", `There is no term ${id}.`);
      }
      // Without its file, anyone could add the term again for everyone.
      checkDelivery(context.person, await accessNow(context), {}, deliveryOf(removed));
      checkRevision(before, revision);
      return { text: undefined, message: `Remove ${nameFor(removed)}`, result: removed };
    }),
  }),
});

/**
 * Throws unless the file about to be written is the one the person last saw, so nothing they
 * approved, such as who may read the term, has changed since. `before` is read under the lock.
 */
function checkRevision(before: string | undefined, revision: string | undefined): void {
  if (revision !== (before === undefined ? undefined : revisionOf(before))) {
    throw new CommandError(
      "conflict",
      "The term changed, or was added or removed. Read it again with term.list and pass its current revision, or none for a new term.",
    );
  }
}

const accessNow = async ({ repoDir }: Context): Promise<Access> =>
  parseAccess(await readAccessFile(repoDir));

/** Who gets it, without the fields that say nothing. */
const deliveryOf = ({
  activation,
  audience,
  alwaysFor,
}: { readonly [K in keyof Delivery]: Delivery[K] | undefined }): Delivery => ({
  ...(activation === undefined ? {} : { activation }),
  ...(audience === undefined ? {} : { audience }),
  ...(alwaysFor === undefined ? {} : { alwaysFor }),
});

/** The term in a commit's message, which people who can't read it may see. */
const nameFor = (term: Term, before?: Term | null): string =>
  [term, before ?? {}].some(isRestricted) ? "a restricted term" : `term "${term.title}"`;

/** The term with each delivery field it leaves out as it was, so an edit never widens who reads it. */
function filled(
  { activation, audience, alwaysFor, revision: _was, ...words }: TermInput,
  before?: Term,
): Term {
  const next = activation ?? before?.activation;
  // Turning always off says nobody always has it, so who did goes too.
  const had = next === "always" ? before?.alwaysFor : undefined;
  return {
    ...words,
    ...deliveryOf({
      activation: next,
      audience: audience === undefined ? before?.audience : (audience ?? undefined),
      alwaysFor: alwaysFor === undefined ? had : (alwaysFor ?? undefined),
    }),
  };
}

/**
 * The term's file with the term saved, the term as it reads back, and the one with its id it
 * replaces. Throws when the saved file would have problems, such as a name another term has, or
 * when the person may not change who gets it.
 */
async function place(
  context: Context,
  before: string | undefined,
  given: TermInput,
): Promise<{ readonly text: string; readonly saved: Term; readonly replaces: Term | null }> {
  const { open, hidden } = await termsApart(context);
  if (hidden.some(({ id }) => id === given.id)) {
    throw new CommandError("conflict", TAKEN);
  }
  const replaces = open.find(({ id }) => id === given.id);
  const term = filled(given, replaces);
  checkDelivery(
    context.person,
    await accessNow(context),
    deliveryOf(term),
    replaces && deliveryOf(replaces),
  );
  const text = printTerm(before, term);
  const checked = savedTerm(term.id, text);
  if ("problems" in checked) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  const saved = checked.value;
  const own = new Set([term.id]);
  const shared = sharedNames([...open.filter(({ id }) => id !== term.id), saved], own);
  if (shared.length > 0) {
    throw new CommandError("invalid_input", shared.join(" "));
  }
  if (sharedNames([...hidden, saved], own).length > 0) {
    throw new CommandError("invalid_input", TAKEN);
  }
  return { text, saved, replaces: replaces ?? null };
}

// Two terms can't share a word, so this does tell someone that a word they typed is taken.
const TAKEN =
  "A term you can't open already uses this id or one of these names. Choose others, or ask an admin.";

/** Warnings for each of the term's names that a metric or dimension the person sees has. */
async function clashes(context: Context, term: Term): Promise<string[]> {
  const meta = await visibleMeta(context);
  return clashesWithCubeModel([term], definitionsOf(meta));
}
