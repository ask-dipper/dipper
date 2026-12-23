// What a dynamic summary does at a spending limit (concept/models-and-usage.md#caps). People who see
// the same data share one saved summary, so one person's limit must not stop it for the others.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { clientRepo, contextIn, SALES } from "../commands/client-repo.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { memoryLedger } from "../usage/memory.ts";
import type { Caps } from "../usage/caps.ts";
import { dynamicResult } from "./dynamic-result.ts";
import { runDueSummaries } from "./summary-pass.ts";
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
async function openedWith(caps: Caps, app = APP) {
  const repoDir = await clientRepo(false, app);
  const libraryDir = await mkdtemp(join(tmpdir(), "dipper-summary-"));
  const ledger = memoryLedger();
  const summaryWriter: SummaryWriter = {
    model: "test/fast",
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
      }),
  };
  const context = (email: string): Context => ({
    ...contextIn(repoDir, email, fake.cube),
    libraryDir,
    ledger,
    summaryWriter,
    caps,
  });
  return {
    ledger,
    show: async (email: string, mode: "saved" | "open" | "refresh") =>
      dynamicResult(context(email), TARGET, mode),
    pass: async () => {
      const errors: unknown[] = [];
      const checked = await runDueSummaries({
        repoDir,
        weekStart: "monday",
        contextOf: async (email) => Promise.resolve(context(email)),
        report: (error) => errors.push(error),
      });
      expect(errors).toEqual([]);
      return checked;
    },
  };
}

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
