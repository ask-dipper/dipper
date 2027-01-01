// The AI summary of a change someone is asked to allow: only for a long one, paid for like any other
// AI use, and never in the way when there is none.
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { runCommand } from "../registry.ts";
import { explainChange } from "./explain.ts";
import type { QuickReply, QuickRequest } from "./quick-writer.ts";

const cube = fakeCube();
const usage = {
  inputTokens: 18,
  outputTokens: 9,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.01,
};
const COMMANDS = { run: runCommand };
const LONG = {
  question: "Publish the metric orders.repeat_customers?",
  effect: "Adds the metric to orders. ".repeat(12),
  details: "draft.publish\n  kind: metric",
};

let sam: Context;
let asked: QuickRequest[];
/** What the model answers, in order. */
let replies: (Partial<QuickReply> | { refused: string })[];

beforeEach(async () => {
  asked = [];
  replies = [];
  sam = {
    ...cube.as("sam@acme.com", await fixtureRepo()),
    ...memoryStores((error) => {
      throw error;
    }),
    quickWriter: {
      model: "faux/one",
      ask: async (request) => {
        asked.push(request);
        return Promise.resolve({ usage, hostKey: false, ...replies.shift() });
      },
    },
  };
});

const says = (result: string, also: string | null = null) => ({
  value: { rows: [{ row: 1, result, also }] },
});

it("gives none when the model fails, is refused, or answers with a link", async () => {
  replies = [{ failed: true }];
  expect(await explainChange(COMMANDS, sam, LONG)).toBeUndefined();
  replies = [{ refused: "The host's limit is reached." }];
  expect(await explainChange(COMMANDS, sam, LONG)).toBeUndefined();
  replies = [says("See https://elsewhere.example")];
  expect(await explainChange(COMMANDS, sam, LONG)).toBeUndefined();
  expect(await explainChange(COMMANDS, { ...sam, quickWriter: undefined }, LONG)).toBeUndefined();
});

it("tells the model when it sees only part of the change", async () => {
  replies = [says("Replaces the company description.")];
  await explainChange(COMMANDS, sam, { ...LONG, details: "x".repeat(20_000) });
  expect(asked[0]?.data.length).toBeLessThan(9000);
  expect(asked[0]?.data).toContain("more characters not shown to you");
});
