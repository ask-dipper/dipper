// What the chat does after a code run for the commands its script ran (concept/sandbox.md).
import { execFileSync } from "node:child_process";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analysisFixture,
  chatSandbox,
  contextFor,
  fixtureRepo,
  runCommand,
  startFakeCube,
  trendSteps,
  type Context,
  type ScriptStep,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { failed, messageText, said, withText } from "../content/blocks.ts";
import { cardsIn, withScriptCards } from "../conversations/script-cards.ts";
import { scriptBlock } from "../conversations/script-steps.ts";
import { withCubeBatch } from "../hooks/cube-batch.ts";
import { testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

interface Options {
  readonly email?: string;
  readonly error?: string;
  readonly repoDir?: string;
  /** The SQLite file to keep the conversation in. */
  readonly file?: string;
  readonly extra?: Partial<Context>;
}

/** What the AI model read of the script's result. */
function toldIn(messages: readonly Message[]) {
  const result = messages.findLast((message) => message.role === "toolResult");
  return {
    text: result === undefined ? "" : messageText(result.content),
    images: result?.content.filter(({ type }) => type === "image") ?? [],
  };
}

/** Has the agent run one script that makes these calls, and returns what the chat then showed. */
async function chatScript(steps: readonly ScriptStep[], options: Options = {}) {
  await using data = await mkdtempDisposable(join(tmpdir(), "script-steps-"));
  const { email = "maya@acme.com", error, extra = {} } = options;
  const repoDir = options.repoDir ?? (await fixtureRepo());
  const seen: Message[][] = [];
  const sandbox = chatSandbox(steps, error === undefined ? {} : { error });
  const config = { repoDir, cube: cube.cube, dataDir: data.path };
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    file: options.file,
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
  return {
    id,
    detail,
    events,
    ...toldIn(seen.at(-1) ?? []),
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
  const { end, saved, images, text } = await chatScript([custom("lab-one"), custom("lab-two")]);
  const customPreviews = [{ app: "lab-one" }, { app: "lab-two" }];
  expect(end).toMatchObject({ customPreviews });
  expect(saved).toMatchObject({ customPreviews });
  expect(images).toHaveLength(2);
  expect(text).toContain("The next picture is of lab-one's draft.");
  expect(saved).toHaveProperty("images.length", 2);
  expect(end).toHaveProperty("images.length", 2);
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
  const read = said(
    JSON.stringify({ result: { label: "Custom calculation", printed: "", calls, ms: 1 } }),
  );
  expect(withCubeBatch(call, read)).toMatchObject({
    control: { addTools: ["publish_cube_drafts"] },
  });
  expect(withCubeBatch(call, failed("invalid_input: Oops."))).not.toHaveProperty("control");
});

it.each([undefined, "Oops."])(
  "shows the card of a function a script ran, live and after a restart: error %p",
  async (error) => {
    await using folder = await mkdtempDisposable(join(tmpdir(), "script-cards-"));
    const file = join(folder.path, "chat.sqlite");
    const ran = await chatScript(trendSteps(cube), {
      file,
      ...(error === undefined ? {} : { error }),
    });
    const verdict = "Orders grew by about 3 per week.";
    const analyses = [
      {
        label: "Custom calculation",
        summary: verdict,
        tables: { trends: { rows: [{ change_per_period: 3 }] } },
      },
    ];
    expect(ran.end).toMatchObject({ ok: error === undefined, analyses });
    // Only the chat reads the card.
    expect(ran.text).not.toContain(verdict);

    const repoDir = await fixtureRepo();
    const { agent } = await testAgent({ repoDir, apiUrl: cube.cube.apiUrl, file });
    const reloaded = await agent.get("maya@acme.com", ran.id);
    expect(reloaded?.history).toEqual(ran.detail?.history);
    expect(ran.saved).toMatchObject({ analyses });
    const read = async (email: string) => {
      const as = await contextFor({ repoDir, cube: cube.cube }, email, { name: "chat" });
      const context = { ...as, surface: { name: "web" as const, via: "picker" as const } };
      const conversations = agent;
      return runCommand(
        "conversation.get",
        { conversation: ran.id },
        { ...context, conversations },
      );
    };
    const mine = await read("maya@acme.com");
    expect(mine).toMatchObject({ ok: true });
    expect(JSON.stringify(mine)).toContain(verdict);
    // Another person's.
    expect(await read("sam@acme.com")).toMatchObject({ ok: false, error: { code: "not_found" } });
    await agent.close();
  },
);

it("shows the last 10 cards of a script, and tells the agent and the person of the rest", async () => {
  const { end, saved, text } = await chatScript(trendSteps(cube, 12));
  expect(end).toMatchObject({ analysesLeftOut: 2 });
  expect(saved).toMatchObject({ analysesLeftOut: 2 });
  expect(saved).toHaveProperty("analyses.length", 10);
  expect(text).toContain("the last 10 of the 12 functions");
});

it("keeps the unusual periods of a long series, in the table its card keeps", () => {
  const fixture = analysisFixture();
  const rows = Array.from({ length: 900 }, (_, value) => ({ value, unusual: value === 899 }));
  const points = { columns: [], rows, truncated: false };
  const result = { ...fixture, tables: { points } };
  const kept = withScriptCards([{ command: "function.run", input: {}, result }], said(""));
  const [card] = cardsIn("code.run", kept.details).analyses ?? [];
  expect(card?.tables["points"]?.rows).toHaveLength(500);
  expect(card?.tables["points"]).toMatchObject({ truncated: true });
  expect(card?.tables["points"]?.rows.at(-1)).toEqual({ value: 899, unusual: true });
});
