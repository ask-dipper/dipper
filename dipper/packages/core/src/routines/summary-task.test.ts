// A routine that sends what an app's dynamic summary says (concept/routines.md#a-routine-without-ai).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { aiKeysOf } from "../ai/keys.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo, SALES } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { memoryLedger } from "../usage/memory.ts";
import { RoutineView } from "./schema.ts";

const SAM = "sam@acme.com";
const HOUR = 3_600_000;
const APP = `${SALES}  - { id: brief, type: dynamic_summary, at: { x: 0, y: 8, w: 12, h: 8 }, prompt: Lead with orders., context: [orders], refresh: { kind: interval, every: 1, unit: hours } }
`;
const fake = salesCube();

async function place(): Promise<{ context: () => Context; later: (hours: number) => void }> {
  const repoDir = await clientRepo(false, APP);
  const libraryDir = await mkdtemp(join(tmpdir(), "dipper-summary-"));
  const stores = memoryStores((error) => {
    throw error;
  });
  const ledger = memoryLedger();
  let at = Date.parse("2026-11-18T13:30:00.000Z");
  let answers = 0;
  const usage = { costUsd: 0.01, inputTokens: 1, outputTokens: 1 };
  const context = (): Context => ({
    ...fake.as(SAM, repoDir),
    ...stores,
    ...{ libraryDir, ledger, now: () => new Date(at), timezone: "UTC" },
    ...{ aiKeys: aiKeysOf({}), caps: { people: {} } },
    summaryWriter: {
      ...{ model: "openai/gpt-6-luna", supportsImages: false },
      generate: async () => {
        answers += 1;
        return Promise.resolve({
          text: `Answer ${String(answers)}.`,
          usage: { ...usage, cacheReadTokens: 0, cacheWriteTokens: 0 },
          hostKey: true,
        });
      },
    },
  });
  return { context, later: (hours) => (at += hours * HOUR) };
}

it("writes the summary again when it is due, and sends it to Inbox", async () => {
  const { context, later } = await place();
  const task = { name: "command:app.summary", input: { app: "sales", component: "brief" } };
  const { id } = answer(
    RoutineView,
    await runCommand("routine.create", { name: "Brief", schedule: "0 * * * *", task }, context()),
  );
  const orders = (count: number) => () => ({
    annotation: { measures: {}, dimensions: {}, segments: {}, timeDimensions: {} },
    data: [{ "orders.count": String(count), "orders.cogs": "2" }],
  });
  const told = async () =>
    (await context().inbox?.get(SAM, `routine-${id}`))?.messages.map(({ text }) => text);
  const pass = async (hours: number) => {
    later(hours);
    fake.replies.push(orders(hours));
    return dueRoutines(context(), undefined, async () => Promise.resolve(context()));
  };
  expect(await pass(1)).toBe(1);
  expect(await told()).toEqual(["Answer 1."]);
  expect(await pass(2)).toBe(1);
  expect(await told()).toEqual(["Answer 2."]);
});
