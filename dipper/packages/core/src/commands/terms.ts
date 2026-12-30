// term.list, term.preview, term.publish, and term.remove (concept/metrics.md#terms). Editors change
// terms with no approval, like events, since a term changes no number. Each change commits like
// a publish.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { Term, TermId } from "../terms/term.ts";
import { printTerm } from "../terms/edit.ts";
import {
  checkTerm,
  clashesWithCubeModel,
  readTerms,
  sharedNames,
  termFile,
} from "../terms/file.ts";
import { definitionsOf } from "../cube/definitions.ts";
import { risksReplacingContacts } from "../surface.ts";

const termText = (term: Omit<Term, "id">): string =>
  [term.title, ...(term.topics ?? []), ...(term.aliases ?? []), term.description].join("\n");

export const termList = defineCommand({
  name: "term.list",
  description:
    "Lists the brand's terms, sorted by id: words the brand uses that have no data in Dipper yet. Asked about one, tell the person it isn't tracked yet instead of answering from a similar metric.",
  input: NOTHING,
  output: Type.Array(Term),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, context) => ({ result: await readTerms(context.repoDir) }),
});

export const termPreview = defineCommand({
  name: "term.preview",
  description:
    "Checks a term and returns it beside the term with its id it would change, without saving it. Warns when one of its names is a metric's or dimension's: a word with data is that metric, not a term. Show it to the person before publishing.",
  input: Term,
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
    const { saved, replaces } = await place(context, before, term);
    return { result: { term: saved, replaces, warnings: await clashes(context, saved) } };
  },
});

export const termPublish = defineCommand({
  name: "term.publish",
  description:
    "Adds the term, or changes the one with its id, in its own Markdown file, and commits the change as the person. Check it with term.preview first.",
  input: Term,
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
      const verb = replaces === null ? "Add" : "Change";
      return { text, message: `${verb} term "${saved.title}"`, result: saved };
    }),
  }),
});

export const termRemove = defineCommand({
  name: "term.remove",
  description:
    "Removes the term with this id and its file, and commits the change as the person. Remove a term once its data has arrived and its words are on the metric or dimension.",
  input: Type.Object({ id: TermId }, { additionalProperties: false }),
  output: Term,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id }, context) => ({
    result: await changeRepoFile(context, termFile(id), async () => {
      const removed = (await readTerms(context.repoDir)).find((term) => term.id === id);
      if (removed === undefined) {
        throw new CommandError("not_found", `There is no term ${id}.`);
      }
      return { text: undefined, message: `Remove term "${removed.title}"`, result: removed };
    }),
  }),
});

/**
 * The term's file with the term saved, the term as it reads back, and the one with its id it
 * replaces. Throws when the saved file would have problems, such as a name another term has.
 */
async function place(
  context: Context,
  before: string | undefined,
  term: Term,
): Promise<{ readonly text: string; readonly saved: Term; readonly replaces: Term | null }> {
  const terms = await readTerms(context.repoDir);
  const text = printTerm(before, term);
  const checked = checkTerm(term.id, text);
  if ("problems" in checked) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  const saved = checked.value;
  const others = terms.filter(({ id }) => id !== term.id);
  const shared = sharedNames([...others, saved], new Set([term.id]));
  if (shared.length > 0) {
    throw new CommandError("invalid_input", shared.join(" "));
  }
  return { text, saved, replaces: terms.find(({ id }) => id === term.id) ?? null };
}

/** Warnings for each of the term's names that a metric or dimension the person sees has. */
async function clashes(context: Context, term: Term): Promise<string[]> {
  const meta = await visibleMeta(context);
  return clashesWithCubeModel([term], definitionsOf(meta));
}
