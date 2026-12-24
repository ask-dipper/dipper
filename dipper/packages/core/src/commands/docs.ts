// Articles explain what Dipper does. Only the live catalog can say which commands
// a particular person can use here. Never put the whole registry in a tool result.
import Type from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { guideFile, guidePages, reads, type GuidePage } from "../guide/pages.ts";
import { searchDocs } from "../guide/search.ts";
import { commandSummary } from "./catalog.ts";

const PageInfo = {
  name: Type.String({ description: "The page's name, used to read it." }),
  title: Type.String(),
  for: Type.Enum(["everyone", "developers"], { description: "Who the page is written for." }),
};
const PageInput = Type.Object(
  { name: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 64 }) },
  { additionalProperties: false },
);

function pageInfo({
  name,
  title,
  for: reader,
}: GuidePage): Pick<GuidePage, "name" | "title" | "for"> {
  return { name, title, for: reader };
}

const Hints = Type.Array(
  Type.Object({
    name: Type.String(),
    about: Type.String(),
    effects: Type.Enum(["read", "write", "external"]),
  }),
);

function hint(command: Command) {
  return { name: command.name, about: commandSummary(command), effects: command.effects };
}

const MAX_HITS = 6;

function matches(query: string, pages: GuidePage[], available: readonly Command[]) {
  const catalog = available.map((command) => ({
    title: command.name,
    text: commandSummary(command),
    command,
  }));
  const names = new Set(catalog.map(({ title }) => title));
  const articles = pages.map((page) => ({
    name: page.name,
    title: page.title,
    text: [page.text, ...page.commands.filter((name) => names.has(name))].join("\n"),
    page,
  }));
  const found = searchDocs(articles, query).slice(0, MAX_HITS);
  // Break ties in favor of this task: “publish” can apply to apps, terms, or drafts.
  const related = new Set(found[0]?.page.commands);
  catalog.sort((a, b) => Number(related.has(b.title)) - Number(related.has(a.title)));
  return {
    pages: found.map(({ page }) => pageInfo(page)),
    commands: searchDocs(catalog, query)
      .slice(0, MAX_HITS)
      .map(({ command }) => hint(command)),
  };
}

export function docsCommands(available: (context: Context) => readonly Command[]): Command[] {
  const search = defineCommand({
    name: "docs.search",
    description:
      "Finds Dipper’s own articles and commands you can use here. Search by task or command name for up to six of each, or omit query to list all readable articles. Read a result with docs.get or command.describe.",
    example: { query: "publish a dashboard" },
    input: Type.Object(
      {
        query: Type.Optional(Type.String({ pattern: "\\S", maxLength: 500 })),
      },
      { additionalProperties: false },
    ),
    output: Type.Object({ pages: Type.Array(Type.Object(PageInfo)), commands: Hints }),
    effects: "read",
    mcp: "analyst",
    thread: true,
    role: "viewer",
    run: async ({ query }, context) => {
      const pages = (await guidePages()).filter((page) => reads(page, context.person));
      if (query === undefined) {
        return { result: { pages: pages.map(pageInfo), commands: [] } };
      }
      return { result: matches(query, pages, available(context)) };
    },
  });

  const get = defineCommand({
    name: "docs.get",
    description:
      "Reads one Dipper article with the related commands available to you here. These depend on role and connection; check workspace setup and access to the specific item separately.",
    example: { name: "build-an-app" },
    input: PageInput,
    output: Type.Object({ ...PageInfo, file: Type.String(), text: Type.String(), commands: Hints }),
    effects: "read",
    mcp: "analyst",
    role: "viewer",
    run: async ({ name }, context) => {
      const page = (await guidePages()).find((each) => each.name === name);
      if (page === undefined || !reads(page, context.person)) {
        throw new CommandError(
          "not_found",
          `No article named ${name}. Use docs.search to find one.`,
        );
      }
      const commands = available(context).filter((command) => page.commands.includes(command.name));
      return {
        result: {
          ...pageInfo(page),
          file: guideFile(name),
          text: page.text,
          commands: commands.map(hint),
        },
      };
    },
  });
  return [search, get];
}
