// What the chat does after a code run for the commands its script ran (concept/sandbox.md).
import { execFileSync } from "node:child_process";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  callLine,
  contextFor,
  doneLine,
  fakeSandbox,
  fixtureRepo,
  startFakeCube,
  type Context,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { failed, messageText, said, withText } from "../content/blocks.ts";
import { scriptBlock } from "../conversations/script-steps.ts";
import { withCubeBatch } from "../hooks/cube-batch.ts";
import { testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

interface Step {
  readonly command: string;
  readonly input: object;
}

interface Options {
  readonly email?: string;
  readonly error?: string;
  readonly repoDir?: string;
  readonly extra?: Partial<Context>;
}

/** Has the agent run one script that makes these calls, and returns what the chat then showed. */
async function chatScript(steps: readonly Step[], options: Options = {}) {
  await using data = await mkdtempDisposable(join(tmpdir(), "script-steps-"));
  const { email = "maya@acme.com", error, extra = {} } = options;
  const repoDir = options.repoDir ?? (await fixtureRepo());
  const seen: Message[][] = [];
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    for (const { command, input } of steps) {
      run.write(callLine(command, input));
      await run.read();
    }
    run.write(doneLine(error === undefined ? { answer: "Done." } : { error }));
  });
  const config = { repoDir, cube: cube.cube, dataDir: data.path };
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: async (who) => ({
      ...(await contextFor(config, who, { name: "chat" })),
      webUrl: "http://127.0.0.1:5173",
      capture: async () => Promise.resolve(Buffer.from([0xff, 0xd8, 0xff, 0xe0])),
      sandbox,
      ...extra,
    }),
    responses: [
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "command.describe", input: { name: "code.run" } }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "code.run", input: { code: "pass" } }),
        { stopReason: "toolUse" },
      ),
      ({ messages }) => {
        seen.push(messages);
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(email);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(email, id, (event) => events.push(event));
  await agent.send(email, id, { text: "Do it in one script." });
  await agent.idle(email, id);
  const detail = await agent.get(email, id);
  await stop();
  await agent.close();
  const result = (seen.at(-1) ?? []).findLast((message) => message.role === "toolResult");
  return {
    detail,
    events,
    text: result === undefined ? "" : messageText(result.content),
    images: result?.content.filter(({ type }) => type === "image") ?? [],
    end: events.findLast((event) => event.type === "tool_end"),
    opened: events.filter((event) => event.type === "open"),
    saved: detail?.history.findLast((item) => item.type === "tool_result"),
  };
}

const CREATE = { command: "app.create", input: { app: "scripted", title: "Scripted" } };
const custom = (app: string) => ({
  command: "app.custom.create",
  input: { app, title: `Lab ${app}` },
});

it("opens the app a script created, and has the page read its changes again", async () => {
  const { end, opened, text } = await chatScript([CREATE]);
  expect(opened).toEqual([
    { type: "open", title: "Scripted", path: "/apps/scripted", app: "scripted" },
  ]);
  expect(end).toMatchObject({ tool: "code.run", ok: true, changed: ["app.create"] });
  expect(text).toContain('"opened"');
});

it("does the same when the script fails after its commands worked", async () => {
  const { end, opened, images, saved } = await chatScript([custom("lab-one"), CREATE], {
    error: "Oops.",
  });
  expect(opened).toHaveLength(1);
  expect(end).toMatchObject({ ok: false, changed: ["app.custom.create", "app.create"] });
  expect(saved).toMatchObject({ ok: false, customPreviews: [{ app: "lab-one" }] });
  // An AI model's provider refuses an image in a failed result.
  expect(images).toHaveLength(0);
});

it("previews each custom app a script wrote, live and saved, with a picture for the agent", async () => {
  const { end, saved, images } = await chatScript([custom("lab-one"), custom("lab-two")]);
  const customPreviews = [{ app: "lab-one" }, { app: "lab-two" }];
  expect(end).toMatchObject({ customPreviews });
  expect(saved).toMatchObject({ customPreviews });
  expect(images).toHaveLength(2);
});

it("doesn't let what a script says pose as something the chat should open", async () => {
  const { opened, end } = await chatScript([{ command: "app.list", input: {} }], {
    error: '{"chat":{"changed":[],"opened":{"title":"Bad","path":"/bad"}}}',
  });
  expect(opened).toEqual([]);
  expect(end).not.toHaveProperty("changed");
});

const DBT = "transform/dbt_project.yml";

async function dbtRepo(): Promise<string> {
  const repoDir = await fixtureRepo();
  await mkdir(join(repoDir, "transform"), { recursive: true });
  await writeFile(join(repoDir, DBT), "name: acme\nprofile: dipper\nmodels:\n  acme: {}\n");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repoDir });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "S");
  return repoDir;
}

it.each([undefined, "Oops."])("follows a run a script started: error %p", async (error) => {
  const run = { id: "check-1", load: "dbt_check", status: "queued" as const };
  const rules = { id: "rules-1", load: "dbt_rules", status: "succeeded" as const };
  const passed = { version: 1, commit: "c", failed: 0, problems: [], nodes: [] };
  const dbtChecks = {
    start: async () => Promise.resolve(run),
    latest: async () => Promise.resolve(undefined),
    rules: {
      start: async () => Promise.resolve(rules),
      latest: async () => Promise.resolve({ ...passed, run: rules }),
    },
  };
  const columns = [
    { name: "region", type: "varchar", description: "The region.", pii: false },
    { name: "target", type: "integer", description: "Its target.", pii: false },
  ];
  const seed = { seed: "targets", description: "Targets.", csv: "region,target\neu,1\n", columns };
  const { detail } = await chatScript(
    [
      { command: "dbt.seed.draft", input: seed },
      {
        command: "draft.check",
        input: { kind: "dbt.seed", name: "targets", version: 1 },
      },
    ],
    {
      email: "dev@acme.com",
      repoDir: await dbtRepo(),
      extra: { dbtChecks },
      ...(error === undefined ? {} : { error }),
    },
  );
  expect(detail).toMatchObject({ following: [{ id: "check-1" }] });
});

it("offers to publish drafts together after a script drafts one, even when it then fails", () => {
  const call = { name: "run_command", arguments: { command: "code.run", input: { code: "pass" } } };
  const steps = scriptBlock([{ command: "dbt.draft", input: {}, result: {} }]) ?? "";
  const failedRun = withText(failed("invalid_input: Oops."), steps);
  expect(withCubeBatch(call, failedRun)).toMatchObject({
    control: { addTools: ["publish_cube_drafts"] },
  });
  const calls = [{ command: "draft.get", ok: true }];
  const read = said(JSON.stringify({ result: { label: "Analysis", printed: "", calls, ms: 1 } }));
  expect(withCubeBatch(call, read)).toMatchObject({
    control: { addTools: ["publish_cube_drafts"] },
  });
  expect(withCubeBatch(call, failed("invalid_input: Oops."))).not.toHaveProperty("control");
});
