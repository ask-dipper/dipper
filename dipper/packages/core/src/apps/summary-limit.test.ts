// What a dynamic summary does at a spending limit (concept/models-and-usage.md#caps). People who see
// the same data share one saved summary, so one person's limit must not stop it for the others.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { aiKeysOf } from "../ai/keys.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { clientRepo, contextIn, SALES } from "../test/client-repo.ts";
import { failure } from "../test/command-error.ts";
import { cubeForRequest } from "../cube/request.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { memoryLedger } from "../usage/memory.ts";
import type { Caps } from "../usage/caps.ts";
import { dynamicResult } from "./dynamic-result.ts";
import { runDueSummaries } from "./summary-pass.ts";
import { summaryView } from "./summary-view.ts";
import type { SummaryWriter } from "./summary-writer.ts";

const LI = "li@acme.com";
const SAM = "sam@acme.com";
const APP = `${SALES}  - { id: brief, type: dynamic_summary, at: { x: 0, y: 8, w: 12, h: 8 }, prompt: Lead with orders., context: [orders], refresh: { kind: manual } }
`;
const TARGET = { app: "sales", component: "brief" };

let fake: FakeCube;
let loads = 0;

beforeAll(async () => {
  fake = await startFakeCube({
    load: (_query, response) => {
      loads += 1;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          data: [{ "orders.count": "6", "orders.cogs": "2" }],
          annotation: { measures: {}, dimensions: {}, segments: {}, timeDimensions: {} },
        }),
      );
    },
  });
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.cogs", kind: "measure", type: "number" },
  ]);
});

afterAll(() => {
  fake.close();
});

/** The app opened by each person in turn, on one library and ledger, with these limits. */
async function openedWith(
  caps: Caps,
  app = APP,
  host?: { readonly limit?: number; readonly onHost: boolean },
) {
  const repoDir = await clientRepo(false, app);
  await writeFile(
    join(repoDir, "dipper.config.yaml"),
    "timezone: UTC\nmodels: { primary: openai/gpt-6.2-sol }\n",
  );
  const libraryDir = await mkdtemp(join(tmpdir(), "dipper-summary-"));
  const ledger = memoryLedger();
  const summaryWriter: SummaryWriter = {
    model: "openai/gpt-6-luna",
    supportsImages: false,
    generate: async () =>
      Promise.resolve({
        text: "Six orders.",
        usage: {
          costUsd: 1,
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        hostKey: true,
      }),
  };
  const context = (email: string): Context => ({
    ...contextIn(repoDir, email, fake.cube),
    libraryDir,
    ledger,
    summaryWriter,
    caps,
    aiHost: { limit: host?.limit, local: false, login: false },
    aiKeys: aiKeysOf(host?.onHost === true ? { aiServerKeys: ["openai"] } : {}),
  });
  return {
    context,
    ledger,
    repoDir,
    show: async (
      email: string,
      mode: "saved" | "open" | "refresh",
      server: Pick<Context, "summaryWriter" | "served"> = {},
    ) => dynamicResult({ ...context(email), ...server }, TARGET, mode),
    pass: async (writes = Infinity) => {
      const errors: unknown[] = [];
      const checked = await runDueSummaries({
        repoDir,
        weekStart: "monday",
        contextOf: async (email) =>
          Promise.resolve(ledger.runs().length < writes ? context(email) : undefined),
        now: context(LI).now,
        report: (error) => errors.push(error),
      });
      expect(errors).toEqual([]);
      return checked;
    },
  };
}

it("checks the visible and masked members together, independent of policy order", async () => {
  const { context } = await openedWith({ people: {} });
  const viewer = context(SAM);
  const view = async (groups: string[]) =>
    summaryView(
      {
        ...viewer,
        cube: cubeForRequest(viewer.cube),
        person: { ...viewer.person, groups },
      },
      TARGET,
    );
  const start = fake.metaReads.length;
  const first = await view(["marketing", "everyone", "finance"]);
  const second = await view(["everyone", "finance", "marketing"]);
  expect([first.slot, first.key]).toEqual([second.slot, second.key]);
  expect(fake.metaReads.slice(start)).toHaveLength(2);

  const members = fake.members.get("finance") ?? [];
  try {
    fake.members.set(
      "finance",
      members.filter(({ name }) => name !== "orders.cogs"),
    );
    const denied = await failure(view(["marketing", "everyone", "finance"]));
    expect(denied.code).toBe("forbidden");
  } finally {
    fake.members.set("finance", members);
  }
});

it("tells only the person at their limit, and lets the next one write it", async () => {
  const { ledger, show } = await openedWith({ people: { [SAM]: 0 } });
  const refused = await show(SAM, "open");
  expect(refused.text).toBeNull();
  expect(refused.problem).toStartWith("You've reached your AI limit");
  expect(await show(LI, "saved")).toEqual({ text: null, updatedAt: null });

  expect(await show(LI, "open")).toMatchObject({ text: "Six orders." });
  expect(ledger.runs().map(({ person }) => person)).toEqual([LI]);

  // They keep reading what others had written.
  const again = await show(SAM, "refresh");
  expect(again.text).toBe("Six orders.");
  expect(again.problem).toStartWith("You've reached your AI limit");
  expect((await show(LI, "saved")).problem).toBeUndefined();
});

it("keeps the last text for everyone at the workspace's limit", async () => {
  const { ledger, show } = await openedWith({ ceilingUsd: 1, people: {} });
  expect(await show(LI, "open")).toMatchObject({ text: "Six orders." });
  const stopped = await show(LI, "refresh");
  expect(stopped.text).toBe("Six orders.");
  expect(stopped.problem).toStartWith("This workspace has reached its AI limit");
  expect(ledger.runs()).toHaveLength(1);
});

it("leads to the workspace's own key where only the host can raise its limit", async () => {
  const { show } = await openedWith({ ceilingUsd: 0, people: {} }, APP, { onHost: true });
  expect((await show(LI, "open")).problem).toBe(
    "This workspace has reached its AI limit for this month. An admin can add the workspace's own AI key in Settings to raise it.",
  );
  const free = await openedWith({ ceilingUsd: 0, people: {} });
  expect((await free.show(LI, "open")).problem).toEndWith("An admin can raise it in Settings.");
});

it("stops summaries on the host's key at the host's limit, and none on the workspace's own", async () => {
  const { show, ledger } = await openedWith({ people: {} }, APP, { limit: 1, onHost: true });
  expect(await show(LI, "open")).toMatchObject({ text: "Six orders." });
  expect(await ledger.hostSpend("2026-11")).toBe(1);
  const stopped = await show(LI, "refresh");
  expect(stopped.text).toBe("Six orders.");
  expect(stopped.problem).toStartWith("This workspace has used up the AI its host pays for");
  expect(ledger.runs()).toHaveLength(1);

  const own = await openedWith({ people: {} }, APP, { limit: 0, onHost: false });
  expect(await own.show(LI, "open")).toMatchObject({ text: "Six orders." });
});

it("writes nothing in the background at the host's limit", async () => {
  const due = APP.replace(", refresh: { kind: manual }", "");
  const { pass, ledger } = await openedWith({ people: {} }, due, { limit: 0, onHost: true });
  await pass();
  expect(ledger.runs()).toEqual([]);
});

it("reads no data for the owner's summaries in the background while they are at their limit", async () => {
  const due = APP.replace(", refresh: { kind: manual }", "").replace(
    `owner: ${LI}`,
    `owner: ${SAM}`,
  );
  const before = loads;
  const stopped = await openedWith({ people: { [SAM]: 0 } }, due);
  expect(await stopped.pass()).toBe(0);
  expect(loads).toBe(before);
  const open = await openedWith({ people: {} }, due);
  expect(await open.pass()).toBe(1);
  expect(loads).toBeGreaterThan(before);
});

it("writes no more of an app's summaries once chat goes off", async () => {
  const due = APP.replace(", refresh: { kind: manual }", "");
  const two = `${due}  - { id: second, type: dynamic_summary, at: { x: 0, y: 16, w: 12, h: 8 }, prompt: Lead with costs., context: [orders] }\n`;
  const { pass, ledger } = await openedWith({ people: {} }, two);
  // As the server answers once chat is off, here from the first summary on.
  expect(await pass(1)).toBe(1);
  expect(ledger.runs()).toHaveLength(1);
  expect(await pass()).toBe(2);
  expect(ledger.runs()).toHaveLength(2);
});

it("goes on to the next summary when it can't read whom to write one as", async () => {
  const due = APP.replace(", refresh: { kind: manual }", "");
  const two = `${due}  - { id: second, type: dynamic_summary, at: { x: 0, y: 16, w: 12, h: 8 }, prompt: Lead with costs., context: [orders] }\n`;
  const { context, ledger, repoDir } = await openedWith({ people: {} }, two);
  const away = new Error("the database is away");
  const errors: unknown[] = [];
  let asked = 0;
  const written = await runDueSummaries({
    repoDir,
    weekStart: "monday",
    contextOf: async (email) => {
      asked += 1;
      return asked === 1 ? Promise.reject(away) : Promise.resolve(context(email));
    },
    now: context(LI).now,
    report: (error) => errors.push(error),
  });
  expect(written).toBe(1);
  expect(errors).toEqual([away]);
  expect(ledger.runs()).toHaveLength(1);
});

it("keeps the last text on Refresh where the web server has no AI model, and names the server elsewhere", async () => {
  const { show } = await openedWith({ people: {} });
  const { text } = await show(SAM, "open");
  const problem = "A fast AI model isn't available for this summary.";
  const noModel = { summaryWriter: undefined, served: true };
  expect(await show(SAM, "refresh", noModel)).toMatchObject({ text, problem });
  const alone = await show(SAM, "refresh", { summaryWriter: undefined }).catch(String);
  expect(alone).toContain("needs Dipper's running web server");
});

it("leaves a summary that keeps failing longer each time, until somebody opens the app", async () => {
  const due = APP.replace(
    ", refresh: { kind: manual }",
    ", refresh: { kind: interval, every: 1, unit: hours }",
  );
  const { context, repoDir } = await openedWith({ people: {} }, due);
  let at = Date.parse("2026-11-18T15:00:00.000Z");
  let tries = 0;
  const now = () => new Date(at);
  const summaryWriter: SummaryWriter = {
    model: "openai/gpt-6-luna",
    supportsImages: false,
    generate: async () => {
      tries += 1;
      return Promise.reject(new CommandError("upstream", "The model is down."));
    },
  };
  const as = (email: string): Context => ({ ...context(email), now, summaryWriter });
  const pass = async () =>
    runDueSummaries({
      ...{ repoDir, weekStart: "monday", now },
      contextOf: async (email) => Promise.resolve(as(email)),
      report: () => undefined,
    });
  const triedAfter: number[] = [];
  for (let minute = 0; minute < 180; minute += 5) {
    const before = tries;
    await pass();
    if (tries > before) {
      triedAfter.push(minute);
    }
    at += 5 * 60_000;
  }
  expect(triedAfter).toEqual([0, 5, 15, 35, 75, 155]);
  await dynamicResult(as(LI), TARGET, "open");
  expect(tries).toBe(triedAfter.length + 1);
});
