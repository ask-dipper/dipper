// term.list, term.preview, term.publish, and term.remove (concept/metrics.md#terms). Editors change
// terms with no approval, like events, since a term changes no number. Each change commits like
// a publish.
import { NOTHING } from "../strict.ts";
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { visibleMeta } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { itemsToChange, repoText } from "../repo/files.ts";
import { changeRepoFile, removeById, type Removal } from "../model/change-repo.ts";
import { Term } from "../terms/term.ts";
import { dropTerm, putTerm } from "../terms/edit.ts";
import { checkTerms, clashesWithCubeModel, readTerms, TERMS_FILE } from "../terms/file.ts";
import { definitionsOf } from "../cube/definitions.ts";
import { risksReplacingContacts } from "../surface.ts";

const termText = (term: Pick<Term, "title" | "aliases" | "description">): string =>
  [term.title, ...(term.aliases ?? []), term.description].join("\n");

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

const TermDraft = Type.Object(
  {
    id: Type.String({
      minLength: 1,
      description:
        "The term's id in terms.yml: lowercase letters, digits, and underscores, such as wholesale_account. An id already there changes that term.",
    }),
    title: Type.String({ minLength: 1, description: "The name people see." }),
    aliases: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        description: "Other words people use for it, such as stockist for wholesale account.",
      }),
    ),
    description: Type.String({ minLength: 1, description: "What the word means to the brand." }),
  },
  { additionalProperties: false },
);

export const termPreview = defineCommand({
  name: "term.preview",
  description:
    "Checks a term and returns it beside the term with its id it would change, without saving it. Warns when one of its names is a metric's or dimension's: a word with data is that metric, not a term. Show it to the person before publishing.",
  input: TermDraft,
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
    const before = await repoText(context.repoDir, TERMS_FILE);
    const { replaces } = place(before, term);
    return { result: { term, replaces, warnings: await clashes(context, term) } };
  },
});

export const termPublish = defineCommand({
  name: "term.publish",
  description:
    "Adds the term, or changes the one with its id, in terms.yml, and commits the change as the person. Check it with term.preview first.",
  input: TermDraft,
  output: Term,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async (term, context) => ({
    result: await changeRepoFile(context, TERMS_FILE, (before) => {
      const { text, replaces } = place(before, term);
      if (
        replaces !== null &&
        risksReplacingContacts(context.surface, termText(replaces), termText(term))
      ) {
        throw new CommandError(
          "conflict",
          "Placeholders could replace contact details in the term. If you can see those details, read the full term with term.list and edit that copy. Otherwise, edit the term from the web app or CLI.",
        );
      }
      const verb = replaces === null ? "Add" : "Change";
      return { text, message: `${verb} term "${term.title}"`, result: term };
    }),
  }),
});

export const termRemove = defineCommand({
  name: "term.remove",
  description:
    "Removes the term with this id from terms.yml, and commits the change as the person. Remove a term once its data has arrived and its words are on the metric or dimension.",
  input: Type.Object({ id: TermDraft.properties.id }, { additionalProperties: false }),
  output: Term,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ id }, context) => ({ result: await removeById(context, id, TERM_REMOVAL) }),
});

/**
 * The file's text with the term saved, and the term with its id it replaces. Throws when the
 * saved file would have problems, such as a name another term has.
 */
function place(before: string | undefined, term: Term): { text: string; replaces: Term | null } {
  const replaces = termsIn(before).find(({ id }) => id === term.id) ?? null;
  const text = putTerm(before, term);
  const checked = checkTerms(text);
  if ("problems" in checked) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return { text, replaces };
}

/** The file's terms. Throws when it has problems, which a change mustn't build on. */
function termsIn(text: string | undefined): Term[] {
  return itemsToChange(TERMS_FILE, text, checkTerms);
}

const TERM_REMOVAL: Removal<Term> = {
  file: TERMS_FILE,
  kind: "term",
  itemsIn: termsIn,
  drop: dropTerm,
};

/** Warnings for each of the term's names that a metric or dimension the person sees has. */
async function clashes(context: Context, term: Term): Promise<string[]> {
  const meta = await visibleMeta(context);
  return clashesWithCubeModel([term], definitionsOf(meta));
}
