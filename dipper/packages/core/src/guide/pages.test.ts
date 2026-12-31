import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { commands } from "../registry.ts";
import { guidePages } from "./pages.ts";

const known = new Set(commands.map(({ name }) => name));

it("lists only commands that exist", async () => {
  const pages = await guidePages();
  const unknown = pages.flatMap((page) =>
    page.commands.filter((name) => !known.has(name)).map((name) => `${page.name}: ${name}`),
  );
  expect(unknown).toEqual([]);
});

it("lists every command a page's text uses", async () => {
  const pages = await guidePages();
  const unlisted = pages.flatMap((page) => {
    const words = new Set(page.text.match(/\b[a-z_]+(?:\.[a-z_]+)+\b/gu));
    return [...words]
      .filter((word) => known.has(word) && !page.commands.includes(word))
      .map((name) => `${page.name}: ${name}`);
  });
  expect(unlisted).toEqual([]);
});

const Example = Type.Object({ command: Type.String(), input: Type.Unknown() });

it("shows only commands' JSON that the commands take", async () => {
  const pages = await guidePages();
  const examples = pages.flatMap((page) =>
    [...page.text.matchAll(/```json\n(\{\s*"command"[\s\S]*?)```/gu)].map(([, json = ""]) => {
      return { page: page.name, ...Value.Parse(Example, JSON.parse(json)) };
    }),
  );
  expect(examples).not.toEqual([]);
  const refused = examples.filter(({ command: name, input }) => {
    const command = commands.find((each) => each.name === name);
    return command === undefined || !Value.Check(command.input, input);
  });
  expect(refused).toEqual([]);
});
