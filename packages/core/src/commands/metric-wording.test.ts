// metric.set_wording over a made-up client repo and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { clientRepo, contextIn, failed, logOf, supportContext } from "./client-repo.ts";

const ORDERS = `# Acme's orders.
cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        title: Orders
        description: >-
          Orders placed, less those
          cancelled since.
        type: count
        meta: { aliases: [order count], better: higher }
      - name: cogs
        title: Cost of goods
        sql: cost
        type: sum
    access_policy:
      - group: everyone
        member_level: { includes: "*", excludes: [cogs] }
      - group: finance
        member_level: { includes: "*" }
`;

const EDITED = ORDERS.replace(
  `        description: >-
          Orders placed, less those
          cancelled since.
        type: count
        meta: { aliases: [order count], better: higher }`,
  `        description: Orders placed and not cancelled.
        type: count
        meta: { aliases: [order count, purchases], better: higher }`,
);

const EDIT = {
  name: "orders.count",
  title: "Orders",
  description: " Orders placed and not cancelled. ",
  aliases: ["order count", " purchases", "purchases"],
};

let fake: FakeCube;

beforeAll(async () => {
  fake = await startFakeCube();
});

afterAll(() => {
  fake.close();
});

beforeEach(() => {
  fake.members.set("everyone", [
    {
      name: "orders.count",
      kind: "measure",
      shortTitle: "Orders",
      meta: { aliases: ["order count"] },
    },
    { name: "visits.count", kind: "measure", shortTitle: "Visits", meta: { aliases: ["traffic"] } },
  ]);
  fake.members.set("finance", [
    { name: "orders.cogs", kind: "measure", shortTitle: "Cost of goods" },
  ]);
});

async function repoWithModel(): Promise<string> {
  const repoDir = await clientRepo(true);
  await mkdir(join(repoDir, "model", "cubes"), { recursive: true });
  await writeFile(join(repoDir, "model", "cubes", "orders.yml"), ORDERS);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Add model"]);
  return repoDir;
}

const as = (email: string, repoDir: string) => contextIn(repoDir, email, fake.cube);
const ordersIn = async (repoDir: string) =>
  readFile(join(repoDir, "model", "cubes", "orders.yml"), "utf8");

describe("metric.set_wording", () => {
  it("writes the description and aliases and commits as the developer", async () => {
    const repoDir = await repoWithModel();
    const set = await runCommand("metric.set_wording", EDIT, as("omar@acme.com", repoDir));
    expect(set).toMatchObject({
      ok: true,
      result: {
        name: "orders.count",
        file: "model/cubes/orders.yml",
        description: "Orders placed and not cancelled.",
        aliases: ["order count", "purchases"],
        warnings: [],
      },
    });
    expect(await ordersIn(repoDir)).toBe(EDITED);
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Edit wording of "Orders"');
  });

  it("renames a metric and sets its icon, and keeps its name in queries", async () => {
    const repoDir = await repoWithModel();
    const set = await runCommand(
      "metric.set_wording",
      { ...EDIT, title: " Paid orders ", icon: "receipt" },
      as("omar@acme.com", repoDir),
    );
    expect(set).toMatchObject({
      ok: true,
      result: { name: "orders.count", title: "Paid orders", icon: "receipt", warnings: [] },
    });
    const text = await ordersIn(repoDir);
    expect(text).toContain("      - name: count\n        title: Paid orders\n");
    expect(text).toContain(
      "        meta: { aliases: [order count, purchases], better: higher, icon: receipt }\n",
    );
    // The commit names the metric as people knew it.
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Edit wording of "Orders"');
  });

  it("refuses another metric's title, and warns about a title that is another's alias", async () => {
    const repoDir = await repoWithModel();
    expect(
      await runCommand(
        "metric.set_wording",
        { ...EDIT, title: "visits" },
        as("omar@acme.com", repoDir),
      ),
    ).toEqual(
      failed(
        "conflict",
        'visits.count is already titled "Visits". A title names one metric. Pick another.',
      ),
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    const set = await runCommand(
      "metric.set_wording",
      { ...EDIT, title: "Traffic" },
      as("omar@acme.com", repoDir),
    );
    expect(set).toMatchObject({
      ok: true,
      result: {
        warnings: [
          '"Traffic" also names visits.count, so the agent will ask which one a question means.',
        ],
      },
    });
  });

  it("unlists a metric that already shares its title, such as a copy written by hand", async () => {
    const repoDir = await repoWithModel();
    fake.members.get("everyone")?.push({
      name: "scorecard.orders",
      kind: "measure",
      shortTitle: "Orders",
    });
    expect(
      await runCommand(
        "metric.set_wording",
        { ...EDIT, unlisted: true },
        as("omar@acme.com", repoDir),
      ),
    ).toMatchObject({ ok: true, result: { title: "Orders", unlisted: true } });
  });

  it("lets the support account edit with any role, and refuses an admin without the developer role", async () => {
    const repoDir = await repoWithModel();
    const nia = await runCommand("metric.set_wording", EDIT, as("nia@acme.com", repoDir));
    expect(nia).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const support = await runCommand(
      "metric.set_wording",
      { ...EDIT, aliases: [] },
      supportContext(repoDir, fake.cube),
    );
    expect(support).toMatchObject({ ok: true, result: { aliases: [] } });
    expect((await logOf(repoDir))[0]).toBe('support@dipper.dev: Edit wording of "Orders"');
  });

  it.each(["sam@acme.com", "li@acme.com"])("refuses %s, who is neither", async (email) => {
    const repoDir = await repoWithModel();
    expect(await runCommand("metric.set_wording", EDIT, as(email, repoDir))).toEqual(
      failed(
        "forbidden",
        "metric.set_wording needs the developer role or higher, or Dipper's support account.",
      ),
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
  });

  it("commits nothing when nothing changes", async () => {
    const repoDir = await repoWithModel();
    const same = {
      name: "orders.count",
      title: "Orders",
      description: "Orders placed, less those cancelled since.",
      aliases: ["order count"],
    };
    const set = await runCommand("metric.set_wording", same, as("omar@acme.com", repoDir));
    expect(set).toMatchObject({ ok: true });
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect((await logOf(repoDir))[0]).toBe("setup@acme.com: Add model");
  });

  it("warns about an alias another metric goes by", async () => {
    const repoDir = await repoWithModel();
    const set = await runCommand(
      "metric.set_wording",
      { ...EDIT, aliases: ["order count", "Traffic"] },
      as("omar@acme.com", repoDir),
    );
    expect(set).toMatchObject({
      ok: true,
      result: {
        warnings: [
          '"Traffic" also names visits.count, so the agent will ask which one a question means.',
        ],
      },
    });
  });

  it("reads a metric the person's groups can't query as missing", async () => {
    const repoDir = await repoWithModel();
    // Nia is in no group but everyone, and only finance sees the cost of goods.
    const edit = {
      name: "orders.cogs",
      title: "Cost of goods",
      description: "What the goods cost.",
      aliases: [],
    };
    const listed = as("nia@acme.com", repoDir);
    const nia = { ...listed, person: { ...listed.person, role: "developer" as const } };
    expect(await runCommand("metric.set_wording", edit, nia)).toEqual(
      failed("not_found", "There is no metric orders.cogs."),
    );
    expect(
      await runCommand("metric.set_wording", edit, as("omar@acme.com", repoDir)),
    ).toMatchObject({ ok: true });
    expect(await ordersIn(repoDir)).toContain(
      "        title: Cost of goods\n        description: What the goods cost.\n        sql: cost\n",
    );
  });

  it("refuses a metric no cube file writes, and a description of spaces", async () => {
    const repoDir = await repoWithModel();
    const visits = {
      name: "visits.count",
      title: "Visits",
      description: "Visits to the store.",
      aliases: [],
    };
    expect(
      await runCommand("metric.set_wording", visits, as("omar@acme.com", repoDir)),
    ).toMatchObject({ ok: false, error: { code: "invalid_file" } });
    expect(
      await runCommand(
        "metric.set_wording",
        { ...EDIT, description: "  " },
        as("omar@acme.com", repoDir),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("sets and clears meta.unlisted without touching other keys", async () => {
    const repoDir = await repoWithModel();
    const hidden = await runCommand(
      "metric.set_wording",
      { ...EDIT, unlisted: true },
      as("omar@acme.com", repoDir),
    );
    expect(hidden).toMatchObject({
      ok: true,
      result: { name: "orders.count", unlisted: true },
    });
    expect(await ordersIn(repoDir)).toContain(
      "meta: { aliases: [order count, purchases], better: higher, unlisted: true }",
    );
    const shown = await runCommand(
      "metric.set_wording",
      { ...EDIT, unlisted: false },
      as("omar@acme.com", repoDir),
    );
    expect(shown).toMatchObject({
      ok: true,
      result: { name: "orders.count", unlisted: false },
    });
    expect(await ordersIn(repoDir)).toContain(
      "meta: { aliases: [order count, purchases], better: higher }",
    );
  });
});
