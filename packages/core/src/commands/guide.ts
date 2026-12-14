// guide.list and guide.get (concept/guide.md): Dipper's own guide, which the agent reads to explain
// how something is done and people read to do it. A page for developers is answered as missing to
// anyone else, as a skill they can't run is.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { CommandError } from "../errors.ts";
import { guideFile, guidePages, reads, type GuidePage } from "../guide/pages.ts";
import { NOTHING } from "../strict.ts";

export const PageInfo = {
  name: Type.String({ description: "The page's name, used to read it." }),
  title: Type.String(),
  for: Type.Enum(["everyone", "developers"], { description: "Who the page is written for." }),
};
export const PageInput = Type.Object(
  { name: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 64 }) },
  { additionalProperties: false },
);

export function pageInfo({
  name,
  title,
  for: reader,
}: GuidePage): Pick<GuidePage, "name" | "title" | "for"> {
  return { name, title, for: reader };
}

const Summary = {
  ...PageInfo,
  commands: Type.Array(Type.String(), { description: "The commands its steps use." }),
};

const guideList = defineCommand({
  name: "guide.list",
  description:
    "Lists the pages of Dipper’s guide you can read and the commands each mentions. Use docs.search to find a topic and commands available on this connection.",
  guidance:
    "Use for the original guide index. Prefer docs.search and docs.get for help with a task; they check which commands are available here.",
  input: NOTHING,
  output: Type.Array(Type.Object(Summary)),
  effects: "read",
  role: "viewer",
  run: async (_input, context) => ({
    result: (await guidePages())
      .filter((page) => reads(page, context.person))
      .map((page) => ({ ...pageInfo(page), commands: [...page.commands] })),
  }),
});

const guideGet = defineCommand({
  name: "guide.get",
  description:
    "Loads one page of Dipper's guide as Markdown: what the task gives, who can do it, its steps, and what to do when it goes wrong. Dipper wrote the page, so follow it.",
  input: PageInput,
  output: Type.Object({ ...Summary, file: Type.String(), text: Type.String() }),
  effects: "read",
  role: "viewer",
  run: async ({ name }, context) => {
    const page = (await guidePages()).find((each) => each.name === name);
    if (page === undefined || !reads(page, context.person)) {
      throw new CommandError(
        "not_found",
        `The guide has no page named ${name}. guide.list gives the pages.`,
      );
    }
    const { title, for: reader, commands, text } = page;
    return {
      result: { name, title, for: reader, commands: [...commands], file: guideFile(name), text },
    };
  },
});

/** The guide's commands. */
export const guideCommands: readonly Command[] = [guideList, guideGet];
