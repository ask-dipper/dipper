// app.custom.test end to end: the web server compiles a draft's saved checks, Chromium runs them
// in their sandbox, and Review follows the result. Needs Chromium, but no Cube: nothing
// answers its address, which is how a live read fails here.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, memoryStores, runCommand, type Config, type Context } from "@dipper/core";
import { DraftView } from "@dipper/core/browser";
import { closeServers, copyRepoSnapshot, startTestServer } from "@dipper/server/testing";
import { Value } from "typebox/value";
import { afterEach, beforeEach, expect, it } from "bun:test";

const app = "margin-lab";
const unit = "tests/margin.test.ts";
const replay = "tests/apply.interaction.json";
const live = "tests/orders.interaction.json";

const margin = (discount: string) =>
  `export const net = (price: number, off: number): number => price - ${discount};`;
const source = (label: string) => `
import { useState } from "react";
import { dipper } from "@dipper/app-sdk";
import { net } from "./margin.ts";
export default function App() {
  const [price, setPrice] = useState("Not applied");
  const [orders, setOrders] = useState("No orders yet");
  const load = () => dipper.query({ measures: ["orders.count"] }).then(() => setOrders("Loaded"), () => {});
  return <main>
    <button type="button" onClick={() => setPrice("Now " + String(net(100, 10)))}>${label}</button><p>{price}</p>
    <button type="button" onClick={() => void load()}>Load</button><p>{orders}</p>
  </main>;
}`;
const tests = `
import { expect, test } from "@dipper/app-test";
import { dipper } from "@dipper/app-sdk";
import { net } from "../src/margin.ts";
test("takes the discount off", () => { expect(net(100, 10)).toBe(90); });
test("reaches no data, host or page", async () => {
  let said = "";
  await dipper.query({ measures: ["orders.count"] }).catch((error) => { said = error.message; });
  expect(said).toContain("made-up inputs");
  let sent = true;
  await fetch("/api/session").catch(() => { sent = false; });
  expect(sent).toBe(false);
  expect(() => document.cookie).toThrow();
});`;

const stores = memoryStores(() => undefined, { testAudit: true });

let root: string;
let context: Context;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dipper-custom-tests-"));
  const repo = join(root, "repo");
  await copyRepoSnapshot(join(import.meta.dirname, "../../fixtures/client"), repo);
  const config: Config = {
    repoDir: repo,
    dataDir: join(root, "data"),
    cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" },
    webUrl: "http://127.0.0.1:0",
  };
  const { origin } = await startTestServer({}, config);
  context = await contextFor(
    { ...config, webUrl: origin },
    "maya@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
});

afterEach(async () => {
  await closeServers();
  await rm(root, { recursive: true, force: true });
});

const run = async (name: string, input: object = {}) =>
  runCommand(name, { app, ...input }, context);
const edit = async (files: object) => {
  expect(await run("app.custom.edit", { files })).toMatchObject({ ok: true });
};
/** What Review says stops the draft from publishing. */
async function problems(): Promise<unknown> {
  const answer = await run("app.draft.get");
  if (!answer.ok || !Value.Check(DraftView, answer.result)) {
    throw new Error(`app.draft.get failed: ${JSON.stringify(answer)}`);
  }
  return answer.result.problems;
}
const steps = (click: string, text: string) =>
  JSON.stringify({ steps: [{ click, expect: { text } }] });

it("names what blocks publishing until the exact draft's small tests and interactions pass", async () => {
  const files = {
    "src/margin.ts": margin("0"),
    "src/App.tsx": source("Apply"),
    [unit]: tests,
    [replay]: steps("Apply", "Now 90"),
  };
  expect(await run("app.custom.create", { title: "Margin lab", files })).toMatchObject({
    ok: true,
  });
  expect(await run("app.custom.test")).toMatchObject({
    ok: true,
    result: {
      checks: [
        { path: replay, status: "failed", live: false },
        {
          path: unit,
          status: "failed",
          problems: ["takes the discount off: Expected exactly 90, got 100."],
        },
      ],
    },
  });
  expect(await problems()).toEqual([
    expect.stringContaining(replay),
    expect.stringContaining("Expected exactly 90, got 100."),
  ]);
  await edit({ "src/margin.ts": margin("off") });
  expect(await problems()).toEqual([expect.stringContaining("haven't run on this version")]);
  expect(await run("app.custom.test")).toMatchObject({
    ok: true,
    result: { checks: [{ status: "passed", live: false }, { status: "passed" }] },
  });
  expect(await problems()).toEqual([]);
}, 120_000);

it("fails tests that don't compile or never end, and only warns about a live read", async () => {
  const files = {
    "src/margin.ts": margin("off"),
    "src/App.tsx": source("Apply"),
    "tests/import.test.ts": 'import { test } from "vitest"; test("x", () => {});',
    "tests/loop.test.ts":
      'import { test } from "@dipper/app-test"; test("x", () => { for (;;) {} });',
    [live]: steps("Load", "Loaded"),
  };
  const capabilities = { queries: ["orders.count"] };
  expect(
    await run("app.custom.create", { title: "Margin lab", files, capabilities }),
  ).toMatchObject({ ok: true });
  expect(await run("app.custom.test")).toMatchObject({
    ok: true,
    result: {
      checks: [
        { status: "failed", live: false, problems: [expect.stringContaining("vitest")] },
        { status: "failed", live: false, problems: [expect.stringContaining("didn't finish")] },
        { path: live, status: "failed", live: true },
      ],
    },
  });
  await edit({ "tests/import.test.ts": null, "tests/loop.test.ts": null });
  expect(await run("app.custom.test")).toMatchObject({ ok: true });
  // Nothing blocks publishing now. Asking the person to accept the live one is core's to test.
  expect(await problems()).toEqual([]);
}, 180_000);
