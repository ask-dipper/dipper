// A code run edits drafts, and the changes it lists that would ask the person first are asked
// about once, after the run: a yes runs exactly those calls, one by one, and a no runs none
// (concept/sandbox.md).
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callLine, doneLine, fakeSandbox } from "@dipper/core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { rulesFirst } from "../test/rules-first.ts";
import { answerAfter, calls, testAgent, testRepo } from "../test/fixtures.ts";
import { sharedCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";

const cube = sharedCube();

const MAYA = "maya@acme.com";

/** A run that makes these calls, one at a time, then ends. */
const script = (made: readonly [string, JsonObject][]) =>
  fakeSandbox(async (run) => {
    await run.read();
    for (const [name, input] of made) {
      run.write(callLine(name, input));
      await run.read();
    }
    run.write(doneLine({ printed: "done\n" }));
  });

const rename: [string, JsonObject] = ["app.set", { app: "weekly-sales", title: "Weekly revenue" }];
const launch: [string, JsonObject] = [
  "event.publish",
  {
    id: "spring-launch",
    type: "launch",
    title: "Launch",
    dates: { start: "2026-03-05", end: "2026-03-07" },
  },
];

async function started(made: readonly [string, JsonObject][], seen: Message[][]) {
  const repoDir = await testRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-agent-data-"));
  const run = calls("run_command", { command: "code.run", input: { code: "..." } }, "call-1");
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    responses: rulesFirst([run, answerAfter(seen)]),
    dataDir,
    sandbox: script(made),
  });
  const { id } = await agent.create(MAYA);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(MAYA, id, (event) => events.push(event));
  const appFile = join(repoDir, "apps", "weekly-sales", "app.yaml");
  const title = async () => /title: (.*)/.exec(await readFile(appFile, "utf8"))?.[1];
  await agent.send(MAYA, id, { text: "Rename weekly sales and add the launch." });
  await agent.idle(MAYA, id);
  const close = async () => {
    await stop();
    await agent.close();
  };
  return { agent, id, events, title, close };
}

const lastAnswer = (seen: Message[][]) =>
  JSON.stringify((seen.at(-1) ?? []).findLast((message) => message.role === "user"));

describe("a code run's changes that would ask", () => {
  it("are asked about once after the run, each named, and run one by one on Allow", async () => {
    const seen: Message[][] = [];
    const t = await started([rename, launch], seen);
    await eventually(() => {
      expect(t.events).toContainEqual<unknown>(
        expect.objectContaining({
          type: "questions",
          id: "write-call-1",
          kind: "write",
          questions: [
            {
              header: "Permission",
              question: "Make these 2 changes?",
              options: [
                {
                  label: "Allow",
                  description:
                    "- Rename Weekly sales\n- Publish: event.publish\n\nEach takes effect straight away, one by one.",
                },
                { label: "Don't allow", description: "Run none of them." },
              ],
            },
          ],
        }),
      );
    });
    // The run ran neither, and the AI model was told to end its turn.
    expect(await t.title()).toBe("Weekly sales");
    expect(seen).toEqual([]);
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    expect(await t.title()).toBe("Weekly revenue");
    await t.agent.idle(MAYA, t.id);
    const answer = lastAnswer(seen);
    expect(answer).toContain("The person allowed these 2 calls.");
    expect(answer).toContain("1. app.set with");
    expect(answer).toContain("2. event.publish with");
    for (const callId of ["write-call-1.1", "write-call-1.2"]) {
      expect(t.events).toContainEqual<unknown>(
        expect.objectContaining({ type: "tool_end", callId, ok: true }),
      );
    }
    await t.close();
  });

  it("run none of them when the person doesn't allow it", async () => {
    const seen: Message[][] = [];
    const t = await started([rename, launch], seen);
    await eventually(() => {
      expect(t.events).toContainEqual<unknown>(expect.objectContaining({ id: "write-call-1" }));
    });
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(MAYA, t.id);
    expect(await t.title()).toBe("Weekly sales");
    expect(lastAnswer(seen)).toContain("so none of them ran");
    await t.close();
  });

  it("asks about one change as a write the agent made would", async () => {
    const seen: Message[][] = [];
    const t = await started([rename], seen);
    await eventually(() => {
      expect(t.events).toContainEqual<unknown>(
        expect.objectContaining({
          id: "write-call-1",
          questions: [expect.objectContaining({ question: "Rename Weekly sales?" })],
        }),
      );
    });
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    expect(await t.title()).toBe("Weekly revenue");
    await t.close();
  });
});
