// A function that takes long, in chat (concept/chat.md#a-followed-run): the agent says so and ends
// its turn, the person can go on, and Dipper brings the result once, also after a restart.
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analysisFixture, contextFor, fixtureRepo, memoryStores, openSchedule } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterEach, beforeEach, expect, it, jest } from "bun:test";
import { MAYA } from "../test/conversation.ts";
import { testAgent } from "../test/fixtures.ts";

const NAME = "builtins.stats.trend";
/** What Dipper names the code of a function that uses none of the workspace's. */
const BUILTIN = "44136fa355b3678a";
const SECOND = 1000;
const result = analysisFixture();

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

/** Lets this much time pass, with a moment for what is really read and written meanwhile. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(100);
    Bun.sleepSync(1);
    await new Promise((go) => setImmediate(go));
  }
}

async function over<T>(work: Promise<T>): Promise<T> {
  const state = { settled: false };
  const outcome = work.finally(() => {
    state.settled = true;
  });
  outcome.catch(() => undefined); // It is thrown below.
  while (!state.settled) {
    await pass(100);
  }
  return outcome;
}

/** A chat in which the agent has started a function that a server is still to finish. */
async function waiting(
  file: string,
  command = "function.run",
  input: Record<string, string> = { name: NAME },
) {
  const repoDir = await fixtureRepo();
  const opened = memoryStores((error) => {
    throw error;
  });
  // Another server has it: the one here is up, and takes nothing.
  const stores = {
    ...opened,
    work: { ...opened.work, claim: async () => Promise.resolve(undefined) },
  };
  const config = { repoDir, cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } };
  const { stop } = openSchedule(config, stores, {
    report: (_pass, error) => {
      throw error;
    },
  }).startWork();
  const start = async (...said: string[]) => {
    // It reads how a command works before it runs one.
    const calls = [
      fauxToolCall("run_command", { command: "command.describe", input: { name: command } }),
      fauxToolCall("run_command", { command, input }),
    ];
    const { agent, faux } = await testAgent({
      ...{ repoDir, file, apiUrl: config.cube.apiUrl },
      captureContext: async (email) => contextFor(config, email, { name: "chat" }, { stores }),
      responses: [
        ...(said.length > 1 ? calls : []).map((call) =>
          fauxAssistantMessage(call, { stopReason: "toolUse" }),
        ),
        ...said.map((text) => fauxAssistantMessage(text)),
      ],
    });
    return { agent, left: () => faux.getPendingResponseCount() };
  };
  const first = await start("It is still running.", "Sure.", "Sales go up.");
  const { id } = await over(first.agent.create(MAYA));
  const send = async (text: string) => over(first.agent.send(MAYA, id, { text }));
  const say = async (text: string): Promise<void> => {
    await send(text);
    await over(first.agent.idle(MAYA, id));
  };
  await (command === "function.run" ? say : send)("Is there a trend?");
  return {
    ...{ ...first, id, say, start, runs: async () => stores.work.list() },
    /** The function's run ends on the server that has it. */
    end: async () => {
      const [run] = await stores.work.list();
      const ended = new Date().toISOString();
      await stores.work.change([run?.id ?? ""], (runs) => ({
        put: [...runs.values()].map((each) => ({
          ...{ ...each, state: "done", ended, result: { text: "", result } },
        })),
        lines: [],
      }));
    },
    close: async () => {
      await over(first.agent.close());
    },
    stop: async () => over(stop(0)),
  };
}
type Agent = Awaited<ReturnType<typeof testAgent>>["agent"];

/** What the chat shows, a line for each message. */
async function shown(agent: Agent, id: string): Promise<string[]> {
  const { history = [] } = (await over(agent.get(MAYA, id))) ?? {};
  return history.flatMap((item) => ("text" in item ? [`${item.type}: ${item.text}`] : []));
}

const ASKED = ["person: Is there a trend?", "agent: It is still running."];
const ENDED = `dipper: Run of ${NAME} succeeded.`;

it("lets the person go on, and brings the result with its card once it is there", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "function-runs-"));
  const { agent, id, say, end, close, stop } = await waiting(join(folder.path, "chat.sqlite"));
  await say("Thanks. Look at sales meanwhile.");
  await pass(60 * SECOND);
  const before = [...ASKED, "person: Thanks. Look at sales meanwhile.", "agent: Sure."];
  expect(await shown(agent, id)).toEqual(before);
  await end();
  await pass(60 * SECOND);
  expect(await shown(agent, id)).toEqual([...before, ENDED, "agent: Sales go up."]);
  const { history = [] } = (await over(agent.get(MAYA, id))) ?? {};
  expect(history.find(({ type }) => type === "dipper")).toMatchObject({
    analysis: { label: "Custom calculation", summary: result.summary },
  });
  await close();
  await stop();
});

it("brings the result once, whenever the server restarts", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "function-runs-"));
  const { id, end, close, stop, start } = await waiting(join(folder.path, "chat.sqlite"));
  await close();
  await end();
  const TOLD = [...ASKED, ENDED, "agent: Sales go up."];
  for (const said of ["Sales go up.", "Sales go up again."]) {
    const { agent } = await start(said);
    await pass(60 * SECOND);
    expect(await shown(agent, id)).toEqual(TOLD);
    await over(agent.close());
  }
  await stop();
});

it("tells nobody once the person has deleted the chat", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "function-runs-"));
  const { agent, id, left, end, close, stop } = await waiting(join(folder.path, "chat.sqlite"));
  const before = left();
  await over(agent.remove(MAYA, id, async () => Promise.resolve()));
  await end();
  await pass(60 * SECOND);
  expect(await over(agent.get(MAYA, id))).toBeUndefined();
  expect(left()).toBe(before);
  await close();
  await stop();
});

it("ends the run that works out what to ask, when the person presses Stop", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "function-runs-"));
  const input = { name: NAME, code: BUILTIN };
  const file = join(folder.path, "chat.sqlite");
  const { agent, id, runs, close, stop } = await waiting(file, "function.apply", input);
  await pass(5 * SECOND);
  expect(await runs()).toMatchObject([{ ended: null }]);
  await over(agent.abort(MAYA, id));
  await over(agent.idle(MAYA, id));
  await pass(2 * SECOND);
  expect(await runs()).toMatchObject([{ state: "stopped" }]);
  await close();
  await stop();
});
