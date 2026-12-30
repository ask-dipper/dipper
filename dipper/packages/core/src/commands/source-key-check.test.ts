// Testing a saved key: which job starts and with what, what it found, and what is refused before
// anything reaches the tool.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "bun:test";
import type { Context } from "../command.ts";
import type { Looked, Lookups } from "../loads/lookups.ts";
import { runCommand } from "../registry.ts";
import { matching } from "../test/matching.ts";
import { contractWithSetup, setUp } from "../test/sources.ts";

const ASK = { source: "shopify_orders", choices: ["orders", "products"] };
const ENDED = { id: "check-1", status: "succeeded" } as const;
const CHECKS = [
  { label: "Signed in", state: "passed", fix: "", step: "" },
  { label: "Missing permissions", state: "failed", fix: "Add them.", step: "app" },
];

async function setup(looked: Looked = { run: ENDED, found: CHECKS }) {
  const base = await setUp();
  await writeFile(join(base.settingsDir, "shopify.json"), "sealed", { mode: 0o600 });
  const start = vi.fn<Lookups["start"]>().mockResolvedValue({ id: "check-1", status: "queued" });
  const read = vi.fn<Lookups["read"]>().mockResolvedValue(looked);
  if (base.context.sources === undefined) {
    throw new Error("Missing fixture contract");
  }
  const sources = { ...base.context.sources, contract: await contractWithSetup() };
  const context: Context = { ...base.context, sources, lookups: { start, read } };
  return { start, read, context };
}

test("It starts the tool's own test as the person and gives what it found.", async () => {
  const { context, start, read } = await setup();
  expect(await runCommand("source.key.check", ASK, context)).toMatchObject({
    ok: true,
    result: { source: "shopify_orders", run: ENDED, checks: CHECKS },
  });
  expect(start.mock.calls.map(([job, settings]) => [job, settings])).toEqual([
    ["shopify_connection_check", { choices: "orders,products" }],
  ]);
  expect(read.mock.calls[0]?.slice(0, 2)).toEqual(["check-1", "checks"]);
});

test("It goes on waiting for a test that has started, without starting another.", async () => {
  const { context, start } = await setup();
  expect(await runCommand("source.key.check", { ...ASK, run: "check-1" }, context)).toMatchObject({
    ok: true,
    result: { checks: CHECKS },
  });
  expect(start).not.toHaveBeenCalled();
});

test("A test that fails to run says why, which isn't the same as a key that doesn't work.", async () => {
  const run = { id: "check-1", status: "failed" } as const;
  const { context } = await setup({ run, reason: "Shopify didn't answer." });
  expect(await runCommand("source.key.check", ASK, context)).toMatchObject({
    ok: false,
    error: { code: "upstream", message: matching(/Shopify didn't answer/u) },
  });
});

test.each([
  ["invalid_input", { ...ASK, choices: ["payroll"] }],
  ["not_found", { ...ASK, source: "klaviyo" }],
])("It refuses with %s before starting anything.", async (code, ask) => {
  const { context, start } = await setup();
  expect(await runCommand("source.key.check", ask, context)).toMatchObject({
    ok: false,
    error: { code },
  });
  expect(start).not.toHaveBeenCalled();
});

test("A key saves with the store's address however it was pasted.", async () => {
  const { context } = await setup();
  const values = {
    shop_domain: "https://admin.shopify.com/store/acme-dogs/orders",
    access_token: "made-up-token",
  };
  const hosts = ["acme-dogs.myshopify.com"];
  const save = { source: "shopify_orders", values, confirmed: { file: "shopify.json", hosts } };
  expect(await runCommand("source.key.set", save, context)).toMatchObject({
    ok: true,
    result: { key: { set: true, hosts } },
  });
});
