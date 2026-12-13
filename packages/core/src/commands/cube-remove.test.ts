// cube.remove (concept/metrics.md#removing-a-cube), over a made-up client repo and a fake Cube.
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context, Envelope } from "../command.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

/** Omar, a developer, in a new repo: orders, which an app uses and which joins products, and visits. */
async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repoDir);
  return { repoDir, who };
}

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

const fileOf = (repoDir: string, name: string): string =>
  join(repoDir, "model", "cubes", `${name}.yml`);

const isThere = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** A cube beside visits in its file. */
const PAGES = `  # Pages people land on.
  - name: pages
    title: Landing pages
    sql_table: lake.marts.fct_pages
    measures:
      - name: views
        type: count
`;

describe("cube.remove", () => {
  it("removes a cube nothing uses with its file, once Cube runs the model without it", async () => {
    const { repoDir, who } = await omar();
    cubeRuns(fake, "orders.count");
    expect(await runCommand("cube.remove", { cube: "visits" }, who)).toEqual({
      ok: true,
      result: { name: "visits", title: "visits", file: "model/cubes/visits.yml" },
    });
    expect(await isThere(fileOf(repoDir, "visits"))).toBe(false);
    expect(await logOf(repoDir)).toContain('omar@acme.com: Remove cube "visits"');
    // Cube ran a metric of another cube, from a draft that holds the file with no cube in it.
    expect(fake.queries).toHaveLength(1);
    expect(JSON.stringify(fake.queries[0])).toContain("orders.count");
  });

  it("keeps the file's other cubes, and every line of theirs", async () => {
    const { repoDir, who } = await omar();
    const visits = await readFile(fileOf(repoDir, "visits"), "utf8");
    await writeFile(fileOf(repoDir, "visits"), visits + PAGES);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--all", "--message=Add pages"]);
    cubeRuns(fake, "orders.count");
    const removed = await runCommand("cube.remove", { cube: "pages" }, who);
    expect(removed).toMatchObject({ ok: true, result: { name: "pages", title: "Landing pages" } });
    // The comment above it is the cube's own, so it goes too.
    expect(await readFile(fileOf(repoDir, "visits"), "utf8")).toBe(visits);
  });

  it("refuses a cube in use, and names what uses it", async () => {
    const { repoDir, who } = await omar();
    const remove = async (cube: string): Promise<string> =>
      text(await runCommand("cube.remove", { cube }, who));
    expect(await remove("orders")).toBe(
      "orders is used by the app sales. A cube can be removed only while nothing uses it, so nothing that reads it breaks. Take it out of those first.",
    );
    expect(await remove("products")).toBe(
      "products is used by the cube orders, which joins it. A cube can be removed only while nothing uses it, so nothing that reads it breaks. Take it out of those first.",
    );
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await isThere(fileOf(repoDir, "products"))).toBe(true);
    expect(fake.queries).toHaveLength(0);
  });

  it("refuses while a draft would add to the cube or change who sees it", async () => {
    const { repoDir, who } = await omar();
    await runCommand("metric.draft", { ...BIG, cube: "visits" }, who);
    await runCommand(
      "segment.draft",
      {
        cube: "visits",
        title: "Recent visits",
        description: "Visits after the cutoff.",
        sql: "{CUBE}.visited_at > '2025-01-01'",
      },
      who,
    );
    await runCommand("metric.draft", BIG, who);
    await runCommand("cube.access.draft", { cube: "visits", groups: ["finance"] }, who);
    const refused = await runCommand("cube.remove", { cube: "visits" }, who);
    expect(text(refused)).toContain(
      "visits is used by the draft of the metric visits.big_orders, the draft of the segment visits.recent_visits, the draft of who sees it.",
    );
    expect(await isThere(fileOf(repoDir, "visits"))).toBe(true);
  });

  it("removes nothing when Cube can't run the model without it", async () => {
    const { repoDir, who } = await omar();
    fake.replies.push({ error: "Compile error" });
    const failed = await runCommand("cube.remove", { cube: "visits" }, who);
    expect(text(failed)).toContain(
      "Cube couldn't run the model without visits, so nothing was removed.",
    );
    expect(await isThere(fileOf(repoDir, "visits"))).toBe(true);
  });

  it("is for the people who may change the model, and says when there is no such cube", async () => {
    const { repoDir, who } = await omar();
    const sam = { ...who, ...authorIn(fake, "sam@acme.com", repoDir) };
    const refused = await runCommand("cube.remove", { cube: "visits" }, sam);
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const missing = await runCommand("cube.remove", { cube: "refunds" }, who);
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("refuses to remove an extending cube when an app queries an inherited member", async () => {
    const { repoDir, who } = await omar();
    const wholesale = `cubes:\n  - name: wholesale\n    extends: orders\n`;
    await writeFile(fileOf(repoDir, "wholesale"), wholesale);
    await writeFile(
      join(repoDir, "apps", "sales", "app.yaml"),
      `id: sales\ntitle: Wholesale\naccess: { visibility: workspace }\ndatasets:\n  totals: { measures: [wholesale.count] }\nlayout: []\n`,
    );
    await git(repoDir, ["add", "."]);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Add wholesale cube"]);
    const refused = await runCommand("cube.remove", { cube: "wholesale" }, who);
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(refused)).toContain("wholesale is used by the app sales.");
    expect(await isThere(fileOf(repoDir, "wholesale"))).toBe(true);
  });
});
