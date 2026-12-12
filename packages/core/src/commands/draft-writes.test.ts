// Which writes the in-app agent runs without asking: those that change only an app's or a hub's
// draft, which the person reviews before anyone else sees it (concept/agent-runtime.md, "Writes go to drafts").
import { describe, expect, it } from "bun:test";
import { asksFirst } from "../asks.ts";
import { commandsOn } from "../registry.ts";

const chatWrites = commandsOn({ name: "chat" }).filter(({ effects }) => effects === "write");
const chatWrite = (name: string) => {
  const found = chatWrites.find((command) => command.name === name);
  if (found === undefined) {
    throw new Error(`${name} isn't a write on the chat.`);
  }
  return found;
};
const restore = chatWrite("app.restore_version");
const version = { app: "weekly-sales", commit: "0123abc" };

describe("writes the agent runs without asking", () => {
  it("leave publishing, discarding a draft, and every direct write to ask", () => {
    const asked = chatWrites.filter((command) => asksFirst(command, {})).map(({ name }) => name);
    expect(asked).toEqual<unknown>(
      expect.arrayContaining([
        "app.publish",
        "app.discard",
        "app.set",
        "hub.save",
        "hub.remove",
        "event.publish",
      ]),
    );
  });

  it("change an app's draft unasked", () => {
    const unasked = ["app.create", "app.edit"];
    expect(unasked.filter((name) => asksFirst(chatWrite(name), {}))).toEqual([]);
  });

  it("put an earlier version into a draft unasked, unless that discards the draft's changes", () => {
    expect(asksFirst(restore, version)).toBe(false);
    expect(asksFirst(restore, { ...version, replace: false })).toBe(false);
    expect(asksFirst(restore, { ...version, replace: true })).toBe(true);
  });
});
