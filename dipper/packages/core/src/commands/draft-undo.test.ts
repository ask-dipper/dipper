// Taking a change back out of a versioned draft (concept/edit-lifecycle.md), whatever its kind.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { fileStore } from "../drafts/file.ts";
import { runCommand } from "../registry.ts";
import { startFakeCube } from "../cube/fake.ts";
import { authorIn, BIG, repoWithModel, reviewed } from "../test/metric-repo.ts";
import { openDraftStores } from "./draft.ts";

const fake = await startFakeCube();
afterAll(() => {
  fake.close();
});

let repoDir: string;
let dir: string;
beforeEach(async () => {
  repoDir = await repoWithModel();
  dir = await mkdtemp(join(tmpdir(), "dipper-undo-"));
  await reviewed(repoDir, "orders", [{ name: "order_value", pii: false }]);
});

const METRIC = { kind: "metric", name: "orders.big_orders" };

/** The person, with drafts read from their files afresh, as another process would. */
const as = (email: string, scopes: readonly string[] = []): Context => {
  const context = authorIn(fake, email, repoDir);
  const draftStores = openDraftStores((folder, isBody) =>
    fileStore(join(dir, folder), isBody, undefined, true),
  );
  return { ...context, draftStores, person: { ...context.person, scopes: [...scopes] } };
};
const omar = () => as("omar@acme.com");
const li = () => as("li@acme.com", ["warehouse"]);

const draft = async (description: string, who = omar(), version?: number) =>
  runCommand("metric.draft", { ...BIG, description, version }, who);

it("never brings back a change from a draft that was discarded", async () => {
  await draft("One.");
  await draft("Two.");
  await runCommand("draft.discard", METRIC, omar());
  await draft("Three.");
  expect(await runCommand("draft.undo", METRIC, omar())).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("lets an editor undo only in a draft of their own", async () => {
  await draft("One.", li());
  await draft("Two.", li());
  expect(await runCommand("draft.undo", METRIC, li())).toMatchObject({
    ok: true,
    result: { by: "li@acme.com", definition: { description: "One." } },
  });
  await draft("Three.");
  expect(await runCommand("draft.undo", METRIC, li())).toMatchObject({ ok: false });
});
