// Tests for metric.history and metric.restore_version (concept/metrics.md#adding-a-metric): what
// counts as a version of one metric, and what a restore puts in its draft, refuses, and never tells.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Role } from "../access/result.ts";
import type { Context } from "../command.ts";
import { withMemberIds } from "../model/subject-ids.ts";
import { runCommand } from "../registry.ts";
import { removeSummary, unreadVersion } from "./approvals.ts";
import { git } from "../repo/git.ts";
import { commitAll } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";
import { authorIn, ordersIn, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const metric = "orders.count";
const DRAFT = { kind: "metric", name: metric };
const FILE = join("model", "cubes", "orders.yml");
const COUNT = "        type: count\n";

let repoDir: string;

const developer = (): Context => authorIn(fake, "omar@acme.com", repoDir);
/** Li in the repo, in the finance group unless told otherwise, with this role and these scopes. */
function li(role: Role, scopes: readonly string[] = [], groups?: readonly string[]): Context {
  const context = authorIn(fake, "li@acme.com", repoDir);
  const { person } = context;
  return { ...context, person: { ...person, role, scopes, groups: groups ?? person.groups } };
}

const head = async (): Promise<string> => (await git(repoDir, ["rev-parse", "HEAD"])).trim();

/** Changes the orders cube's file by hand, commits it, and returns the commit. */
async function edit(from: string | RegExp, to: string, message = "Edit"): Promise<string> {
  const text = await ordersIn(repoDir);
  const next = text.replace(from, to);
  expect(next).not.toBe(text);
  await writeFile(join(repoDir, FILE), next);
  await commitAll(repoDir, message);
  return head();
}

async function backfillIds(): Promise<void> {
  const text = await ordersIn(repoDir);
  await writeFile(join(repoDir, FILE), withMemberIds(FILE, text));
  await commitAll(repoDir, "Assign IDs");
}

const history = async (context = developer(), of = metric) =>
  runCommand("metric.history", { metric: of }, context);
const restore = async (commit: string, more: object = {}, context = developer()) =>
  runCommand("metric.restore_version", { metric, commit, ...more }, context);
const drafts = async () => runCommand("draft.list", { kind: "metric" }, developer());

/** The history as only what each version says it changed. */
async function messages(of = metric): Promise<string[]> {
  const listed = await history(developer(), of);
  if (!listed.ok || !Array.isArray(listed.result)) {
    throw new Error(JSON.stringify(listed));
  }
  return listed.result.map(({ message }: { message: string }) => message);
}

const refused = (code: string, pattern: RegExp) => ({
  ok: false,
  error: { code, message: matching(pattern) },
});

beforeEach(async () => {
  repoDir = await repoWithModel();
  // A metric can be drafted only over columns somebody has reviewed.
  await reviewed(repoDir, "orders", [
    { name: "order_value", type: "number", pii: false },
    { name: "cost", type: "number", pii: false },
  ]);
});

describe("metric.history", () => {
  it("lists only the commits that changed the metric, and says what each changed", async () => {
    const start = await git(repoDir, ["rev-list", "HEAD", "--", FILE]);
    const added = start.trim().split("\n").at(-1);
    const titled = await edit("title: Orders\n", "title: Orders placed\n", "Secret margin work");
    await edit("title: Cost of goods\n", "title: Cost\n");
    await edit(COUNT, `${COUNT}        format: percent\n        filters: [{ sql: "x > 1" }]\n`);
    expect(await history()).toMatchObject({
      ok: true,
      result: [
        { commit: await head(), message: "Changed the number format and the calculation" },
        { commit: titled, message: "Changed the title" },
        { commit: added, message: "Added the metric" },
      ],
    });
  });

  it("lists a metric the repo's first commit added, and nothing before there is a commit", async () => {
    await rm(join(repoDir, ".git"), { recursive: true });
    await git(repoDir, ["init", "--quiet"]);
    expect(await history()).toEqual({ ok: true, result: [] });
    await commitAll(repoDir, "Start");
    expect(await messages()).toEqual(["Added the metric"]);
    await backfillIds();
    expect(await messages()).toEqual(["Added the metric"]);
  });

  it("names who published each version", async () => {
    await runCommand(
      "metric.set_wording",
      { name: metric, title: "Orders placed", description: "Placed.", aliases: [] },
      developer(),
    );
    expect(await history()).toMatchObject({
      ok: true,
      result: [
        { by: "omar@acme.com", message: "Changed the title, the description, and the other names" },
        { message: "Added the metric" },
      ],
    });
  });

  it("follows the metric past its first ID, a rename, and a move to another file", async () => {
    await backfillIds();
    await edit("- name: count\n        title: Orders", "- name: placed\n        title: Orders");
    await rename(join(repoDir, FILE), join(repoDir, "model", "cubes", "sales.yml"));
    await commitAll(repoDir, "Move");
    await editIn("sales.yml", "title: Orders\n", "title: Orders placed\n");
    fake.members.set("everyone", [{ name: "orders.placed", kind: "measure" }]);
    expect(await messages("orders.placed")).toEqual([
      "Changed the title",
      "Changed the name in queries",
      "Added the metric",
    ]);
  });

  it("stops where another metric had the name", async () => {
    await backfillIds();
    const text = await ordersIn(repoDir);
    const [count = ""] = / {6}- name: count\n[\s\S]*?(?= {6}- name: cogs)/.exec(text) ?? [];
    await edit(count, "");
    await writeFile(
      join(repoDir, FILE),
      (await ordersIn(repoDir)).replace(
        "    measures:\n",
        `    measures:\n${count.replace(/subject_id: \S+?(?=[,\s}])/, "subject_id: 0198c0de-0000-7000-8000-000000000001")}`,
      ),
    );
    await commitAll(repoDir, "Replace");
    expect(await messages()).toEqual(["Added the metric"]);
  });

  it("skips a version nobody can read", async () => {
    const good = await ordersIn(repoDir);
    await edit("cubes:\n", "cubes: [\n", "Break");
    await writeFile(join(repoDir, FILE), good.replace("title: Orders\n", "title: Placed\n"));
    await commitAll(repoDir, "Mend");
    expect(await messages()).toEqual(["Changed the title", "Added the metric"]);
  });

  it("answers the same for a metric the person can't see and one there isn't", async () => {
    const viewer = li("viewer", [], ["everyone"]);
    expect(await history(viewer, "orders.cogs")).toMatchObject(
      refused("not_found", /^There is no metric orders\.cogs\.$/),
    );
    expect(await history(viewer, "orders.nothing")).toMatchObject(
      refused("not_found", /^There is no metric orders\.nothing\.$/),
    );
    expect(await history(viewer)).toMatchObject({ ok: true });
  });
});

/** Changes another of the model's files. */
async function editIn(file: string, from: string, to: string): Promise<void> {
  const path = join(repoDir, "model", "cubes", file);
  await writeFile(path, (await readFile(path, "utf8")).replace(from, to));
  await commitAll(repoDir, "Edit");
}

describe("metric.restore_version", () => {
  const FILTERED = `${COUNT}        filters: [{ sql: "{CUBE}.order_value > 200" }]\n`;

  it("puts that one metric in a draft, and publishes nothing", async () => {
    const old = await edit(COUNT, FILTERED);
    await edit(FILTERED, COUNT);
    await edit("title: Cost of goods\n", "title: Cost\n");
    const [before, last] = [await ordersIn(repoDir), await head()];
    expect(await restore(old.slice(0, 9))).toMatchObject({
      ok: true,
      result: { name: metric, changes: true, visibleTo: ["everyone"], notes: [], version: 1 },
    });
    expect([await ordersIn(repoDir), await head()]).toEqual([before, last]);
    expect(await runCommand("draft.get", DRAFT, developer())).toMatchObject({
      ok: true,
      result: { definition: { filter: "{CUBE}.order_value > 200", title: "Orders" } },
    });
    fake.draftMembers.set("everyone", [{ name: metric, kind: "measure" }]);
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{ [metric]: "3" }],
    });
    expect(await runCommand("draft.publish", { ...DRAFT, version: 1 }, developer())).toMatchObject({
      ok: true,
    });
    const published = await ordersIn(repoDir);
    expect(published).toContain("order_value > 200");
    expect(published).toContain("title: Cost\n");
  });

  it("asks before it replaces a draft, and refuses one that changed since", async () => {
    const old = await edit(COUNT, FILTERED);
    await edit(FILTERED, COUNT);
    expect(await restore(old)).toMatchObject({ ok: true, result: { version: 1 } });
    expect(await restore(old)).toMatchObject(refused("conflict", /already has a draft/));
    expect(await restore(old, { replace: true, version: 9 })).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await restore(old, { replace: true, version: 1 })).toMatchObject({
      ok: true,
      result: { version: 2 },
    });
  });

  it("tells whoever allows it what the open draft held, and needs its version", async () => {
    const old = await edit(COUNT, FILTERED);
    await edit(FILTERED, COUNT);
    expect(await restore(old)).toMatchObject({ ok: true });
    const input = { metric, commit: old, replace: true };
    expect(unreadVersion("metric.restore_version", input)).toContain("draft.get");
    expect(unreadVersion("metric.restore_version", { ...input, version: 1 })).toBeUndefined();
    expect(
      await removeSummary(developer(), "metric.restore_version", { ...input, version: 1 }),
    ).toMatch(/^Throws away the metric's draft, which says: Changes the metric "Orders"/);
  });

  it("keeps who sees the metric now, whoever saw the old version", async () => {
    const old = await edit(COUNT, FILTERED);
    await edit(FILTERED, COUNT);
    await edit("excludes: [cogs]", "excludes: [cogs, count]", "Hide the count");
    fake.members.set("finance", [{ name: metric, kind: "measure" }]);
    const asked = { ...developer(), person: li("developer").person };
    expect(await restore(old, {}, asked)).toMatchObject({
      ok: true,
      result: { visibleTo: ["finance"] },
    });
  });

  it("refuses a version that reads a metric that is gone, or a column now personal", async () => {
    const gone = await edit(COUNT, "        type: number\n        sql: '{gross} / 2'\n");
    const personal = await edit(/type: number\n.*gross.*\n/, "type: sum\n        sql: cost\n");
    await edit("type: sum\n        sql: cost\n        meta", "type: count\n        meta");
    await reviewed(repoDir, "orders", [
      { name: "order_value", type: "number", pii: false },
      { name: "cost", type: "number", pii: true },
    ]);
    expect(await restore(gone)).toMatchObject(
      refused("invalid_input", /no longer fits the model.*no metric or dimension named gross/),
    );
    expect(await restore(personal)).toMatchObject(refused("forbidden", /cost holds customer/));
    expect(await drafts()).toMatchObject({ ok: true, result: [] });
  });

  it("refuses what a draft can't hold, rather than restore another number", async () => {
    const old = await edit(COUNT, `${COUNT}        rolling_window: { trailing: 7 day }\n`);
    await edit("        rolling_window: { trailing: 7 day }\n", "");
    expect(await restore(old)).toMatchObject(refused("invalid_input", /rolling_window/));
    expect(await drafts()).toMatchObject({ ok: true, result: [] });
  });

  it("refuses the version published now, and a commit that didn't change the metric", async () => {
    const same = await edit("title: Orders\n", "title: Placed\n");
    const other = await edit("title: Cost of goods\n", "title: Cost\n");
    expect(await restore(same)).toMatchObject(refused("invalid_input", /nothing to restore/));
    expect(await restore(other)).toMatchObject(refused("not_found", /has no version at/));
  });

  it("says which of today's words it keeps, and the name after a rename", async () => {
    await backfillIds();
    const old = await edit(/ {8}description: >-\n.*\n.*\n/, "");
    await edit("title: Orders\n", "title: Orders\n        description: Placed.\n");
    await edit("- name: count\n        title: Orders", "- name: placed\n        title: Orders");
    fake.members.set("everyone", [{ name: "orders.placed", kind: "measure" }]);
    await edit("title: Orders\n", "title: Placed\n");
    expect(await restore(old, { metric: "orders.placed" })).toMatchObject({
      ok: true,
      result: {
        name: "orders.placed",
        notes: [
          "That version had no description, so the draft keeps today's.",
          "The metric keeps the name it has now, orders.placed.",
        ],
      },
    });
  });

  describe("by an editor with the warehouse scope", () => {
    it("drafts their own, and leaves someone else's draft alone", async () => {
      const old = await edit(COUNT, FILTERED);
      await edit(FILTERED, COUNT);
      expect(await restore(old, {}, li("editor", ["warehouse"]))).toMatchObject({ ok: true });
      expect(await restore(old, { replace: true })).toMatchObject({ ok: true });
      expect(await restore(old, { replace: true }, li("editor", ["warehouse"]))).toMatchObject(
        refused("forbidden", /Someone else is drafting orders\.count/),
      );
    });

    it("never says which member an old version used that they can't see", async () => {
      const hidden = await edit(COUNT, "        type: number\n        sql: '{cogs} / 2'\n");
      const gone = await edit("{cogs} / 2", "{gross} / 2");
      await edit(/type: number\n.*gross.*\n/, "type: count\n");
      const analyst = li("editor", ["warehouse"], ["everyone"]);
      const answers = [await restore(hidden, {}, analyst), await restore(gone, {}, analyst)];
      expect(answers[0]).toMatchObject(refused("forbidden", /^That version uses something/));
      expect(answers[1]).toEqual(answers[0]);
      expect(JSON.stringify(await history(analyst))).not.toMatch(/cogs|gross/);
    });

    it("is refused to anyone who may not draft a metric", async () => {
      const old = await head();
      expect(await restore(old, {}, li("editor"))).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    });
  });
});
