import type { Decider } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { it, expect, vi } from "bun:test";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { answerAfter, runs, testAgent } from "../test/fixtures.ts";

const shared = sharedRepoAndCube();
const email = "sam@acme.com";
const ask = "What reports are available?";
async function chat(first: string, discovery: Decider, generated = false) {
  const seen: Message[][] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    discovery,
    responses: [
      (context) => {
        seen.push(context.messages);
        return runs("app.list", {}, "list");
      },
      answerAfter(seen),
      answerAfter(seen),
    ],
  });
  try {
    const { id } = await agent.create(email);
    const updates: unknown[] = [];
    const stop = await agent.watch(email, id, (event) => {
      if (event.type === "discovery") {
        updates.push(event.activity);
      }
    });
    for (const text of [first, "Follow up"]) {
      await agent.send(email, id, {
        text: text.replace("reports", "[reports](app:internal)"),
        ...(generated ? {} : { typed: text }),
        page: { title: "Private page", path: "/private" },
      });
      await agent.idle(email, id);
    }
    expect(seen).toHaveLength(3);
    const activity = (await agent.get(email, id))?.discovery;
    await stop();
    expect(updates).toEqual(activity === undefined ? [] : [activity]);
    return { prompt: JSON.stringify(seen[0]), activity };
  } finally {
    await agent.close();
  }
}
it("preloads three local schemas once from only the typed opening text, not the page, tool results or follow-ups", async () => {
  const discovery = vi.fn<Decider>(async ({ questions }) =>
    Promise.resolve({
      ok: true,
      probabilities: Object.fromEntries(
        Object.entries(questions).map(([key, q]) => [
          key,
          / (app\.list|hub\.list|skill\.list|term\.list):/.test(q.instructions) ? 0.91 : 0.3,
        ]),
      ),
    }),
  );
  const { prompt, activity } = await chat(ask, discovery);
  const commands = Array.from(
    prompt.matchAll(/((?:app|term|hub|skill)[.]list): 91%/g),
    (match) => match[1] ?? "",
  );
  expect(commands).toHaveLength(3);
  expect(activity).toEqual({ status: "preloaded", commands });
  expect(discovery).toHaveBeenCalledTimes(1);
  expect(discovery.mock.calls[0]?.[0].state).toBe(ask);
  expect(JSON.stringify(discovery.mock.calls)).not.toMatch(/Private page|source\.add:/);
  expect(prompt).toContain("Possible commands for the opening request");
  expect(prompt.match(/91%/g)).toHaveLength(3);
  expect(prompt).toContain("These are the command.describe results");
});
it("keeps ordinary chat working on timeout and never substitutes a follow-up for an oversized opener", async () => {
  const decide = vi.fn<Decider>(async () => Promise.resolve({ ok: false, reason: "timeout" }));
  const { prompt, activity } = await chat(ask, decide);
  expect(prompt).not.toContain("Possible commands for the opening request");
  expect(activity).toEqual({ status: "timeout" });
  expect(decide).toHaveBeenCalledOnce();
  expect(
    (await chat("Draft the missing metric for Secret sketch", decide, true)).activity,
  ).toBeUndefined();
  expect((await chat("x".repeat(4001), decide)).activity).toBeUndefined();
  expect(decide).toHaveBeenCalledOnce();
});
it("distinguishes a completed check with no matches from an unavailable Jev", async () => {
  const empty = await chat(ask, async () => Promise.resolve({ ok: true, probabilities: {} }));
  expect(empty.activity).toEqual({ status: "empty" });
  const offline = await chat(ask, async () => Promise.resolve({ ok: false, reason: "network" }));
  expect(offline.activity).toEqual({ status: "unavailable" });
});
