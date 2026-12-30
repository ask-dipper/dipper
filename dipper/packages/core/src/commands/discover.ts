import Type, { type Static } from "typebox";
import { visibleApps } from "../apps/files.ts";
import { FoundApp, type App } from "@dipper/contracts";
import { placedComponents } from "../apps/tree.ts";
import { visibleHubs, type VisibleHub } from "../hubs/files.ts";
import { HubId } from "../hubs/schema.ts";
import { finder, textsOf } from "../library/found.ts";
import { skillsFor } from "../skills/repo.ts";
import type { Skill } from "../skills/file.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { visibleMeta } from "../cube/request.ts";
import { Definition, definitionsOf } from "../cube/definitions.ts";
import { readModelReach } from "../model/view-reach.ts";
import { Term } from "../terms/term.ts";
import { namedTerm, readTerms } from "../terms/file.ts";
import { keysOf, namedIn } from "../model/match-names.ts";

const FoundTerm = Type.Object({
  ...Term.properties,
  exact: Type.Optional(
    Type.Literal(true, { description: "The text names it by its title or an alias." }),
  ),
});
type FoundTerm = Static<typeof FoundTerm>;

const FoundHub = Type.Object({
  id: HubId,
  title: Type.String(),
  description: Type.Optional(Type.String()),
  apps: Type.Array(Type.String(), { description: "The ids of the apps it holds." }),
});

const FoundSkill = Type.Object({
  name: Type.String({ description: "The skill's name, which skill.get reads." }),
  description: Type.String(),
});

/** The most of a found app's component titles listed. */
const MOST_SHOWN = 5;

export const discover = defineCommand({
  name: "discover",
  summary: "Finds metrics, dimensions, and apps by the words people use.",
  example: { text: "net revenue" },
  description:
    "Searches Cube metrics, dimensions, and segments, the brand's terms, and the apps, hubs, and skills the person can open. Scores one point per whole word in name, title, description, aliases, or an app's component titles (singular matches plural), and less for a title spelled close to a word nothing has. Exact title or alias matches come first, then highest scores. Empty text lists everything but skills. Words naming more than one entry appear under ambiguous, and match reports exact, partial, close, or none for non-empty searches.",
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
          description: "Include unlisted metrics and dimensions.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    match: Type.Optional(
      Type.Enum(["exact", "partial", "close", "none"], {
        description:
          "Whether the search text matched a title or alias exactly (exact), only matched loose keywords (partial), only matched by a close spelling, so check it is what was meant (close), or found nothing (none). Omitted when text is empty.",
      }),
    ),
    definitions: Type.Array(Definition, {
      description: "The metrics, dimensions, and segments that match.",
    }),
    terms: Type.Array(FoundTerm, {
      description: "The terms that match: words the brand uses that have no data yet.",
    }),
    apps: Type.Array(
      Type.Object({
        ...FoundApp.properties,
        shows: Type.Optional(
          Type.Array(Type.String(), {
            description: "The titles of its components that match, 5 at most.",
          }),
        ),
      }),
      { description: "The apps that match." },
    ),
    hubs: Type.Array(FoundHub, { description: "The hubs that match, by title or description." }),
    skills: Type.Array(FoundSkill, { description: "The skills whose name matches." }),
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
    "Call it first when a question names a metric, a dimension, an app, or a business topic in the person's own words. It gives member names, the dates each matching metric can use, and the ids of apps, hubs, and skills. Search written context separately with context.search. Use a date from the metric's cube and respect splitsOnly. For an untracked term, say it isn't tracked yet rather than answering from a similar metric. When ambiguous lists more than one match, take the one the page and the conversation point to and say which you used; ask only when nothing points to one. When match is close, say which name you took the words to mean. To list every metric or read one's whole definition, use metric.list instead.",
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ text, query, include_unlisted }, context) => {
    const search = searchQuery(text, query);
    // One-letter words, such as the s in what's, appear in almost every entry.
    const words = [...new Set(keysOf(search))].filter((word) => word.length > 1);
    const [meta, apps, hubs, skills, terms, reach] = await Promise.all([
      visibleMeta(context),
      visibleApps(context),
      visibleHubs(context),
      skillsFor(context),
      readTerms(context.repoDir),
      readModelReach(context.repoDir),
    ]);
    const definitions = definitionsOf(meta, { includeUnlisted: include_unlisted === true, reach });
    // A term's id has no dot, so it never shares a name with a member.
    const { exact, ambiguous } = namedIn(search, [...definitions, ...terms.map(namedTerm)]);
    const catalogs = {
      definitions: {
        entries: definitions.map((d): Definition =>
          exact.has(d.name) ? { ...d, exact: true } : d,
        ),
        nameOf: ({ name }: Definition) => name,
      },
      terms: {
        entries: terms.map((t): FoundTerm => (exact.has(t.id) ? { ...t, exact: true } : t)),
        nameOf: ({ id }: FoundTerm) => id,
      },
      apps: { entries: apps.map(searchedApp), nameOf: ({ id }: SearchedApp) => id },
      hubs: { entries: hubs.map(searchedHub), nameOf: ({ id }: Static<typeof FoundHub>) => id },
      skills: {
        entries: words.length === 0 ? [] : skills.map(searchedSkill),
        nameOf: ({ name }: SearchedSkill) => name,
      },
    };
    const { find, matches, onlyNear } = finder(search, words, [
      ...textsOf(catalogs.definitions),
      ...textsOf(catalogs.terms),
      ...textsOf(catalogs.apps),
      ...textsOf(catalogs.hubs),
      ...textsOf(catalogs.skills),
    ]);
    const found = {
      definitions: find(catalogs.definitions),
      terms: find(catalogs.terms),
      apps: find(catalogs.apps).map((app) => foundApp(app, matches)),
      hubs: find(catalogs.hubs),
      skills: find(catalogs.skills).map(({ name, does }) => ({ name, description: does })),
    };
    const match = matchKind(words.length, exact.size, Object.values(found), onlyNear());
    includeDates(found.definitions, definitions);
    return {
      result: {
        ...(match === undefined ? {} : { match }),
        ...found,
        ambiguous,
      },
    };
  },
});

function searchQuery(text: string | undefined, query: string | undefined): string {
  if (text !== undefined && query !== undefined) {
    throw new CommandError("invalid_input", "Give text or query, not both.");
  }
  if (text === undefined && query === undefined) {
    throw new CommandError(
      "invalid_input",
      'Give text (or query) to search for. Use "" to list everything.',
    );
  }
  return text ?? query ?? "";
}

type SearchedApp = FoundApp & { readonly shows: readonly string[] };

/** An app that isn't archived, with its components' titles, as the app's own search reads it. */
function searchedApp(app: App): SearchedApp {
  const { id, title, description } = app;
  const shows = placedComponents(app).flatMap(({ component }) => component.title ?? []);
  const about = description === undefined ? {} : { description };
  return { id, title, ...about, shows };
}

/** The app with only the component titles that match. */
function foundApp({ shows, ...app }: SearchedApp, matches: (title: string) => boolean) {
  const named = shows.filter(matches);
  return named.length === 0 ? app : { ...app, shows: [...new Set(named)].slice(0, MOST_SHOWN) };
}

function searchedHub({ hub, apps }: VisibleHub): Static<typeof FoundHub> {
  const { id, title, description } = hub;
  return { id, title, ...(description === undefined ? {} : { description }), apps };
}

/** A skill is found by its name: its description names too many things it only works with. */
interface SearchedSkill {
  readonly name: string;
  readonly title: string;
  readonly does: string;
}

const searchedSkill = ({ name, description }: Skill): SearchedSkill => ({
  name,
  title: name.replaceAll("-", " "),
  does: description,
});

function matchKind(
  wordCount: number,
  exactCount: number,
  lists: readonly (readonly unknown[])[],
  onlyNear: boolean,
): "exact" | "partial" | "close" | "none" | undefined {
  if (wordCount === 0) {
    return undefined;
  }
  if (exactCount > 0) {
    return "exact";
  }
  if (lists.every((list) => list.length === 0)) {
    return "none";
  }
  return onlyNear ? "close" : "partial";
}

/** Keeps date choices beside the metrics they filter, including summary copies. */
function includeDates(matches: Definition[], definitions: readonly Definition[]): void {
  const found = new Set(matches.map(({ name }) => name));
  const measures = matches.flatMap(({ kind, name, copies }) =>
    kind === "measure" ? [name, ...(copies ?? [])] : [],
  );
  const cubes = new Set(measures.map((name) => name.split(".")[0]));
  for (const date of definitions) {
    if (date.granularities === undefined || found.has(date.name)) {
      continue;
    }
    if (
      cubes.has(date.name.split(".")[0]) &&
      (date.splitsOnly === undefined || date.splitsOnly.some((name) => measures.includes(name)))
    ) {
      matches.push(date);
    }
  }
}
