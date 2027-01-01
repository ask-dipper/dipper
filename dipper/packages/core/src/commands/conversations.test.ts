// Who may run the conversation commands, and what they and the routine commands say away from the
// web server, which holds the conversations. What they do with an agent is tested in
// packages/agent/src/chat/conversation-commands.test.ts.
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { withRuns } from "../routines/history.ts";
import { memoryJobs } from "../jobs/store.ts";
import { memoryRoutines } from "../routines/store.ts";
import { testContext } from "../test/context.ts";
import { ACCESS } from "../test/client-repo.ts";

function contextOf(parts: Partial<Context> = {}, email = "sam@acme.com"): Context {
  return testContext({
    person: findPerson(ACCESS, email),
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir: "fixtures/client",
    routines: withRuns(memoryRoutines(), memoryJobs()),
    ...parts,
  });
}

const errorOf = async (name: string, input: unknown, context: Context) => {
  const answer = await runCommand(name, input, context);
  return answer.ok ? undefined : answer.error;
};

it("refuses a personal API token and a render token", async () => {
  const token = contextOf({ surface: { name: "web", via: "token" } });
  expect((await errorOf("conversation.list", {}, token))?.code).toBe("forbidden");
  const render = contextOf({ surface: { name: "web", via: "render" } });
  expect((await errorOf("conversation.get", { conversation: "1" }, render))?.code).toBe(
    "forbidden",
  );
});

it("won't save a one-off for a conversation it can't check", async () => {
  const context = contextOf();
  const error = await errorOf(
    "routine.create",
    { name: "Later", prompt: "Hi", runAt: "2026-12-01T09:00:00-05:00", conversation: "nope" },
    context,
  );
  expect(error?.code).toBe("not_set_up");
  expect(await context.routines?.list()).toEqual([]);
});
