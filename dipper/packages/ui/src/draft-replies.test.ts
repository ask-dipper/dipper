// The page publishes and discards every kind of draft, whatever that kind answers. The replies are
// the commands' own, so a kind added later is read here too.
import { expect, it } from "bun:test";
import { commandsOn, DRAFT_KINDS } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { parsed } from "./client/response.ts";
import { stackCommands } from "./client/stack-api.ts";

const Shape = Type.Object({
  anyOf: Type.Optional(Type.Array(Type.Unknown())),
  allOf: Type.Optional(Type.Array(Type.Unknown())),
  properties: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
});

/** Every reply a command's output allows, one for each schema it unites, with the fields it has. */
function repliesOf(schema: unknown): object[] {
  const { anyOf, allOf, properties = {} } = Value.Parse(Shape, schema);
  if (anyOf !== undefined) {
    return anyOf.flatMap(repliesOf);
  }
  const fields = Object.fromEntries(Object.keys(properties).map((name) => [name, "helpdesk"]));
  const parts = (allOf ?? []).flatMap(repliesOf);
  return [parts.reduce((reply, part) => ({ ...reply, ...part }), fields)];
}

const DRAFT = { kind: "source.pipe", name: "helpdesk", version: 1 };

it.each([
  ["draft.publish", "publishKeptDraft"],
  ["draft.discard", "discardKeptDraft"],
] as const)("takes what %s answers for every kind as done", async (name, method) => {
  const command = commandsOn({ name: "web", via: "session" }).find((each) => each.name === name);
  const replies = repliesOf(command?.output);
  expect(replies.length).toBeGreaterThanOrEqual(DRAFT_KINDS.length);
  for (const reply of replies) {
    const api = stackCommands(async (_name, _input, output) =>
      Promise.resolve(parsed(output, reply)),
    );
    const failed = await api[method](DRAFT).catch(() => Object.keys(reply));
    expect(failed).toBeUndefined();
  }
});
