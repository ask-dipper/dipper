// list_apps' hubs: listed with hub.list's own input, and a failure to list them said, not hidden.
import type { CallToolResult } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { withHubs } from "./hubs.ts";

const APPS: CallToolResult = {
  content: [{ type: "text", text: '{"result":[{"id":"margins"}]}' }],
  structuredContent: { result: [{ id: "margins" }] },
};
const HUBS: CallToolResult = {
  content: [{ type: "text", text: '{"result":[{"id":"sales"}]}' }],
  structuredContent: { result: [{ id: "sales" }] },
};
const FAILED: CallToolResult = {
  isError: true,
  content: [{ type: "text", text: "upstream: The hubs folder can't be read." }],
};

/** Runs hub.list with a fixed reply, and keeps what it was called with. */
function fakeRun(reply: CallToolResult) {
  const calls: { name: string; input: unknown }[] = [];
  const run = async (name: string, input: unknown) => {
    calls.push({ name, input });
    return Promise.resolve(reply);
  };
  return { calls, run };
}

describe("list_apps' hubs", () => {
  it("lists the hubs beside the apps, with hub.list's own input", async () => {
    const { calls, run } = fakeRun(HUBS);
    const listed = await withHubs(APPS, { archived: true, search: "x" }, { run });
    expect(calls).toEqual([{ name: "hub.list", input: { archived: true } }]);
    const both = { result: [{ id: "margins" }], hubs: [{ id: "sales" }] };
    expect(listed.structuredContent).toEqual(both);
    expect(listed.content).toEqual([{ type: "text", text: JSON.stringify(both) }]);
    await withHubs(APPS, {}, { run });
    expect(calls[1]).toEqual({ name: "hub.list", input: {} });
  });

  it("says why the hubs aren't listed, and logs it as the server's own failure", async () => {
    const logged: Error[] = [];
    const { run } = fakeRun(FAILED);
    const listed = await withHubs(APPS, {}, { run, logError: (error) => logged.push(error) });
    expect(listed.structuredContent).toEqual({
      result: [{ id: "margins" }],
      hubsError: "The hubs couldn't be listed: upstream: The hubs folder can't be read.",
    });
    expect(logged).toEqual([
      new Error("list_apps couldn't list hubs: upstream: The hubs folder can't be read."),
    ]);
  });

  it("leaves a failed app.list as it is, without listing hubs", async () => {
    const { calls, run } = fakeRun(HUBS);
    await expect(withHubs(FAILED, {}, { run })).resolves.toBe(FAILED);
    expect(calls).toEqual([]);
  });
});
