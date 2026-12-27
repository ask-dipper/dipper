// What an admin may still change in access.yaml while a cube file isn't valid YAML
// (concept/access.md#renaming-and-removing-a-group).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { commitAll, logOf } from "../test/client-repo.ts";

const fake = fakeCube(resetCube);
const ORDERS_FILE = "model/cubes/orders.yml";
const MAYA = "maya@acme.com";

/** The metric tests' repo, with a managed view for finance over orders, whose file is broken. */
async function brokenRepo(): Promise<string> {
  const repoDir = await repoWithModel();
  await mkdir(join(repoDir, "model/views"), { recursive: true });
  await writeFile(
    join(repoDir, "model/views/sales.yml"),
    `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes: [{ join_path: orders, includes: [count] }]
    access_policy: [{ group: finance, member_level: { includes: [count] } }]
`,
  );
  const file = join(repoDir, ORDERS_FILE);
  await writeFile(file, `${await readFile(file, "utf8")}\n<<<<<<< ours\n`);
  await commitAll(repoDir, "Merge badly");
  return repoDir;
}

it("still takes a person out of a group, and out of the workspace, beside a managed view", async () => {
  const repoDir = await brokenRepo();
  const before = await logOf(repoDir);
  for (const op of [
    { op: "group.remove_people", group: "finance", people: ["li@acme.com"] },
    { op: "person.remove", email: "sam@acme.com" },
  ]) {
    const reply = await runCommand("access.edit", { ops: [op] }, fake.as(MAYA, repoDir));
    expect(reply).toMatchObject({ ok: true });
  }
  expect(await readFile(join(repoDir, "access.yaml"), "utf8")).not.toContain("sam@acme.com");
  expect(await logOf(repoDir)).toHaveLength(before.length + 2);
});

it("refuses to rename or remove a group or a scope, names the file, and changes nothing", async () => {
  const repoDir = await brokenRepo();
  const scopes = { op: "scope.create", scope: "wages", description: "Pay." };
  expect(await runCommand("access.edit", { ops: [scopes] }, fake.as(MAYA, repoDir))).toMatchObject({
    ok: true,
  });
  const before = await logOf(repoDir);
  for (const op of [
    { op: "group.rename", group: "finance", to: "money" },
    { op: "group.remove", group: "marketing" },
    { op: "scope.rename", scope: "wages", to: "pay" },
    { op: "scope.remove", scope: "wages" },
  ]) {
    const reply = await runCommand("access.edit", { ops: [op] }, fake.as(MAYA, repoDir));
    expect(reply).toMatchObject({ ok: false, error: { code: "invalid_file" } });
    expect(JSON.stringify(reply)).toContain(ORDERS_FILE);
  }
  expect(await logOf(repoDir)).toEqual(before);
});
