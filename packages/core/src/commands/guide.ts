// guide.list and guide.get (concept/guide.md): Dipper's own guide, which the agent reads to explain
// how something is done and people read to do it. A page for developers is answered as missing to
// anyone else, as a skill they can't run is.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { CommandError } from "../errors.ts";
import { guideFile, guidePages, reads } from "../guide/pages.ts";
import { NOTHING } from "../strict.ts";

const Summary = {
  name: Type.String({ description: "The page's name, which guide.get takes." }),
  title: Type.String(),
  for: Type.Enum(["everyone", "developers"], { description: "Who the page is written for." }),
  commands: Type.Array(Type.String(), { description: "The commands its steps use." }),
};

const guideList = defineCommand({
  name: "guide.list",
  description:
    "Lists the pages of Dipper's guide the person may read: how Dipper builds a pipeline, and a page for each step, from connecting a tool to making its data chartable. Each has its name, its title, who it is for, and the commands its steps use. guide.get loads one.",
  guidance:
    "Use when someone asks how something is done in Dipper, what comes next, or who can do it, before you explain it from memory.",
  input: NOTHING,
  output: Type.Array(Type.Object(Summary)),
  effects: "read",
  role: "viewer",
  run: async (_input, context) => ({
    result: (await guidePages())
      .filter((page) => reads(page, context.person))
      .map(({ name, title, for: reader, commands }) => ({
        name,
        title,
        for: reader,
        commands: [...commands],
      })),
  }),
});

const guideGet = defineCommand({
  name: "guide.get",
  description:
    "Loads one page of Dipper's guide as Markdown: what the step gives, who can do it, its steps, what changes and where, and what to do when it goes wrong. Dipper wrote the page, so follow it.",
  input: Type.Object(
    { name: Type.String({ pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", maxLength: 64 }) },
    { additionalProperties: false },
  ),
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
