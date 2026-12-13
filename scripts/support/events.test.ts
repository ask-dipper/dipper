import { test, expect, onTestFinished } from "bun:test";
import { scriptedAgent } from "@dipper/agent/testing";
import { watchConversation } from "./events.ts";

test("the developer window gets initial idle, streamed text and the native run end, then releases the watch", async () => {
  const agent = await scriptedAgent({
    repoDir: "fixtures/client",
    apiUrl: "http://127.0.0.1:1",
    replies: ["Local answer."],
  });
  onTestFinished(async () => agent.close());
  const email = "support@dipper.dev";
  const { id } = await agent.create(email);
  const watch = await watchConversation(agent, email, id);
  expect(await watch.next()).toContainEqual({ type: "idle" });
  await agent.send(email, id, { text: "Hello", requestId: "test" });
  await agent.idle(email, id);
  let text = "";
  let done = false;
  while (!done) {
    for (const event of await watch.next()) {
      if (event.type === "text") {
        text += event.delta;
      }
      if (event.type === "run_end") {
        done = true;
      }
    }
  }
  expect(text).toBe("Local answer.");
  const pending = watch.next();
  await watch.close();
  expect(await pending).toEqual([]);
  expect(await watch.next()).toEqual([]);
});
