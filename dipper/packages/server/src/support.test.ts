// What a developer's chat, which runs on their own machine, shows after a script it ran in a workspace
// (concept/sandbox.md): each result crosses to it with contact details masked.
import { createServer } from "node:http";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptedSupport } from "@dipper/agent/testing";
import type { AgentEvent } from "@dipper/agent/browser";
import {
  analysisFixture,
  chatSandbox,
  contextFor,
  fixtureRepo,
  memoryStores,
  startFakeCube,
  trendSteps,
  type ScriptStep,
} from "@dipper/core";
import { afterAll, expect, it } from "bun:test";
import express from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { call, portOf } from "../test/http-harness.ts";
import { supportRoutes } from "./support.ts";

const DEV = "support@dipper.dev";
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const Review = Type.Object({ review: Type.String() });
type Reply = Readonly<Record<string, unknown>>;
const Reply = Type.Record(Type.String(), Type.Unknown());

interface Options {
  readonly error?: string;
  /** Changes what the workspace answers a script with, as an older one would. */
  readonly answer?: (reply: Reply) => Reply;
}

/** Has a developer's chat run a script of these calls in a workspace, and returns what it showed. */
async function remoteScript(steps: readonly ScriptStep[], options: Options = {}) {
  await using data = await mkdtempDisposable(join(tmpdir(), "support-"));
  const { error, answer = (reply) => reply } = options;
  const config = { repoDir: await fixtureRepo(), cube: cube.cube, dataDir: data.path };
  const statistic = { ...analysisFixture(), summary: "Most orders came from sam@example.com." };
  const app = express();
  app.use(express.json());
  app.use(
    supportRoutes({
      feedback: memoryStores(() => undefined).feedback,
      whoIs: async () => Promise.resolve({ via: "session", email: DEV }),
      contextOf: async (email) => ({
        ...(await contextFor(config, email, { name: "chat" })),
        sandbox: chatSandbox(steps, {
          result: statistic,
          ...(error === undefined ? {} : { error }),
        }),
      }),
    }),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = portOf(server);
  const post = async (name: string, body: object): Promise<Reply> => {
    const reply = await call(port, `/api/support/${name}`, { body });
    return Value.Parse(Reply, JSON.parse(reply.body));
  };
  const start = scriptedSupport([
    { tool: "run_command", args: { command: "command.describe", input: { name: "code.run" } } },
    { tool: "run_command", args: { command: "code.run", input: { code: "pass" } } },
    "Done.",
  ]);
  const agent = await start({
    check: async () => Promise.resolve(),
    post: async (name, input, { confirmed, ...rest } = {}) => {
      const body = { expected: DEV, input, ...rest };
      const first = await post(name, body);
      const reply =
        confirmed === true && Value.Check(Review, first)
          ? await post(name, { ...body, ticket: first.review })
          : first;
      return name === "code.run" ? answer(reply) : reply;
    },
  });
  const { id } = await agent.create(DEV);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(DEV, id, (event) => events.push(event));
  await agent.send(DEV, id, { text: "Do it in one script." });
  await agent.idle(DEV, id);
  const detail = await agent.get(DEV, id);
  await stop();
  await agent.close();
  server.close();
  return {
    end: events.findLast((event) => event.type === "tool_end"),
    opened: events.filter((event) => event.type === "open"),
    saved: detail?.history.findLast((item) => item.type === "tool_result"),
  };
}

const CREATE = { command: "app.create", input: { app: "scripted", title: "For sam@example.com" } };
const CUSTOM = { command: "app.custom.create", input: { app: "lab", title: "Lab" } };

it.each([undefined, "Oops."])(
  "opens, previews, and shows cards with contact details masked: error %p",
  async (error) => {
    const { end, opened, saved } = await remoteScript(
      [CREATE, CUSTOM, ...trendSteps(cube)],
      error === undefined ? {} : { error },
    );
    const shown = { customPreviews: [{ app: "lab" }], analyses: [{ label: "Analysis" }] };
    expect(end).toMatchObject({ ok: error === undefined, ...shown });
    expect(saved).toMatchObject(shown);
    expect(opened).toMatchObject([{ app: "scripted" }]);
    expect(JSON.stringify([end, opened, saved])).not.toContain("sam@example.com");
  },
);

// Before scripts sent their calls, a workspace named the commands and nothing more.
const older = ({ scriptCalls: _calls, ...reply }: Reply): Reply => reply;

it.each([undefined, "Oops."])(
  "has pages read again after an older workspace's script, though it can't show more: error %p",
  async (error) => {
    const list = { command: "app.list", input: {} };
    const { end, opened } = await remoteScript([CREATE, list, ...trendSteps(cube)], {
      answer: older,
      ...(error === undefined ? {} : { error }),
    });
    expect(opened).toEqual([]);
    expect(end).toMatchObject({ changed: ["app.create"] });
  },
);
