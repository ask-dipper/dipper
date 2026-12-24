// A workspace that runs an older Dipper names the commands a script ran, without what they returned.
import { expect, it } from "bun:test";
import type { ScriptCall } from "@dipper/core";
import { lostSteps } from "../conversations/script-steps.ts";
import { supportCommand } from "./commands.ts";

/** What the agent is told after a script, from the workspace's reply to it. */
async function told(reply: object): Promise<string | undefined> {
  const calls: ScriptCall[] = [];
  const workspace = {
    check: async () => Promise.resolve(),
    post: async () => Promise.resolve(reply),
  };
  const onScriptCall = async (call: ScriptCall) => {
    calls.push(call);
    return Promise.resolve();
  };
  await supportCommand(workspace, "code.run", { code: "pass" }, {}, { onScriptCall });
  return lostSteps(calls);
}

const ran = (...commands: string[]) => ({
  ok: true,
  result: {
    label: "Analysis",
    printed: "",
    calls: commands.map((command) => ({ command, ok: true })),
    ms: 1,
  },
});
const failedAfter = (commands: string) => ({
  ok: false,
  error: {
    code: "invalid_input",
    message: `The script stopped with an error:\nOops.\nCalls that worked before that: ${commands}.`,
  },
});

it("tells the agent which commands the chat couldn't show or follow", async () => {
  const lost = "did with app.create, view.open, draft.check.";
  expect(await told(ran("app.create", "app.list", "view.open", "draft.check"))).toContain(lost);
  expect(await told(failedAfter("app.create, app.list, view.open, draft.check"))).toContain(lost);
});

it("says nothing of reads, or of changes that wait for the person", async () => {
  expect(await told(ran("app.list", "app.workbook.create"))).toBeUndefined();
  expect(await told(failedAfter("app.list, app.workbook.create"))).toBeUndefined();
});

it("says nothing when the workspace sent what each command returned", async () => {
  const scriptCalls = [{ command: "app.create", input: {}, result: { id: "a" } }];
  expect(await told({ ...ran("app.create"), scriptCalls })).toBeUndefined();
});
