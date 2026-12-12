import Type, { type Static } from "typebox";
import { listApps } from "../apps/files.ts";
import { FoundApp } from "@dipper/contracts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { loadMeta } from "../cube/client.ts";
import { Definition, definitionsOf } from "../cube/definitions.ts";
import { readModelReach } from "../model/view-reach.ts";
import { Term } from "../terms/term.ts";
import { namedTerm, readTerms } from "../terms/file.ts";
import { catalogKeys, keysOf, namedIn } from "../metrics/match-names.ts";

const FoundTerm = Type.Object({
  ...Term.properties,
  exact: Type.Optional(
    Type.Literal(true, { description: "The text names it by its title or an alias." }),
  ),
});
type FoundTerm = Static<typeof FoundTerm>;

/** What a search reads in an entry: its name, title, description, and aliases. */
interface Searchable {
  readonly title: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  readonly exact?: true;
}

export const discover = defineCommand({
  name: "discover",
  summary: "Finds metrics, dimensions, and apps by the words people use.",
  example: { text: "net revenue" },
  description:
    "Searches Cube metrics, dimensions, and segments, the brand's terms, and the apps the person's groups can see. Scores one point per whole word in name, title, description, or aliases (singular matches plural). Exact title or alias matches come first, then highest scores. Empty text lists everything. Words naming more than one entry appear under ambiguous.",
  input: Type.Object(
    {
      text: Type.Optional(
        Type.String({
          description: "Words to look for, such as net revenue by channel. Case doesn't matter.",
        }),
      ),
      query: Type.Optional(
        Type.String({
          description: "Alias for text.",
        }),
      ),
      include_unlisted: Type.Optional(
        Type.Boolean({
          description: "Include unlisted metrics.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    definitions: Type.Array(Definition, {
      description: "The metrics, dimensions, and segments that match.",
    }),
    terms: Type.Array(FoundTerm, {
      description: "The terms that match: words the brand uses that have no data yet.",
    }),
    apps: Type.Array(FoundApp, { description: "The apps that match." }),
    ambiguous: Type.Array(
      Type.Object({
        words: Type.String({ description: "The words in the text, such as sales." }),
        names: Type.Array(Type.String(), {
          description:
            "The metrics, dimensions, and terms they could mean, each listed in definitions (metrics and dimensions) or terms, with its meaning.",
        }),
      }),
      { description: "Words in the text that name more than one metric, dimension, or term." },
    ),
  }),
  guidance:
    "Call it first when a question names a metric, a dimension, or an app in the person's own words. It gives the member names and app ids the other tools take. For an untracked term, say it isn't tracked yet rather than answering from a similar metric. When ambiguous lists more than one match, take the one the page and the conversation point to and say which you used; ask only when nothing points to one. To list every metric or read one's whole definition, use metric.list instead.",
  effects: "read",
  role: "viewer",
  run: async ({ text, query, include_unlisted }, context) => {
    if (text !== undefined && query !== undefined) {
      throw new CommandError("invalid_input", "Give text or query, not both.");
    }
    if (text === undefined && query === undefined) {
      throw new CommandError(
        "invalid_input",
        'Give text (or query) to search for. Use "" to list everything.',
      );
    }
    const search = text ?? query ?? "";
    const [meta, apps, terms, reach] = await Promise.all([
      loadMeta(context.cube, context.person.groups, context.signal),
      listApps(context),
      readTerms(context.repoDir),
      readModelReach(context.repoDir),
    ]);
    // One-letter words, such as the s in what's, appear in almost every entry.
    const words = [...new Set(keysOf(search))].filter((word) => word.length > 1);
    const definitions = definitionsOf(meta, { includeUnlisted: include_unlisted === true, reach });
    // A term's id has no dot, so it never shares a name with a member.
    const { exact, ambiguous } = namedIn(search, [...definitions, ...terms.map(namedTerm)]);
    const marked = definitions.map((definition): Definition =>
      exact.has(definition.name) ? { ...definition, exact: true } : definition,
    );
    const markedTerms = terms.map((term): FoundTerm =>
      exact.has(term.id) ? { ...term, exact: true } : term,
    );
    return {
      result: {
        definitions: ranked(marked, words, (definition) => definition.name),
        terms: ranked(markedTerms, words, (term) => term.id),
        apps: ranked(apps, words, (app) => app.id),
        ambiguous,
      },
    };
  },
});

/**
 * The entries that match a word, or every entry when there are none. Exact matches come first,
 * then the highest scores, then by name.
 */
function ranked<T extends Searchable>(
  entries: readonly T[],
  words: readonly string[],
  nameOf: (entry: T) => string,
): T[] {
  const keys = catalogKeys();
  const scored = entries.map((entry) => {
    if (words.length === 0) {
      return { entry, score: 0 };
    }
    const { title, description = "", aliases = [] } = entry;
    const own = new Set(keys([nameOf(entry), title, description, ...aliases].join(" ")));
    return { entry, score: words.filter((word) => own.has(word)).length };
  });
  const exactness = (entry: T) => (entry.exact === true ? 1 : 0);
  return scored
    .filter(({ score }) => words.length === 0 || score > 0)
    .toSorted(
      (a, b) =>
        exactness(b.entry) - exactness(a.entry) ||
        b.score - a.score ||
        nameOf(a.entry).localeCompare(nameOf(b.entry)),
    )
    .map(({ entry }) => entry);
}
