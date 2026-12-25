// When the web server has Cube compile a changed model: as the change is made, not when the next
// person asks. Cube takes a second or more, and everyone after them waits for the same compile.
import { readdir } from "node:fs/promises";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const { filter: _, ...ALL } = BIG;
const NAMED = { kind: "metric", name: "orders.big_orders" };

let cli: Context;
let served: Context;
beforeEach(async () => {
  cli = authorIn(fake, "omar@acme.com", await repoWithModel());
  served = { ...cli, served: true };
});

/** The drafts Cube could read, once a compile nobody waits for has started. */
async function draftsNow(): Promise<string[]> {
  await Bun.sleep(100);
  return readdir(cli.cubeDrafts ?? "").catch(() => []);
}

/** A compile nobody waits for reads the member list for no groups, which no person's read does. */
const ahead = (): number => fake.metaReads.filter((groups) => groups.length === 0).length;

it("compiles a saved draft before its preview asks, as the draft the preview runs", async () => {
  expect(await runCommand("metric.draft", ALL, served)).toMatchObject({ ok: true });
  const compiled = await draftsNow();
  expect(compiled).toHaveLength(1);
  expect(ahead()).toBe(1);
  await runCommand("draft.preview", NAMED, served);
  expect(await draftsNow()).toEqual(compiled);
});

it("compiles the live model once a change to it is written", async () => {
  await runCommand("metric.draft", ALL, cli);
  const publish = { ...NAMED, version: 1 };
  fake.members
    .get("everyone")
    ?.push({ name: NAMED.name, kind: "measure", shortTitle: "Big orders" });
  const row = { [NAMED.name]: "7" };
  fake.replies.push(cubeReply([row], { measures: { [NAMED.name]: "Big orders" } }));
  expect(await runCommand("draft.publish", publish, served)).toMatchObject({ ok: true });
  await draftsNow();
  expect(ahead()).toBe(1);
});

it("leaves the compile to the next question in a process that ends with its command", async () => {
  await runCommand("metric.draft", ALL, cli);
  expect(await draftsNow()).toEqual([]);
  expect(ahead()).toBe(0);
});
