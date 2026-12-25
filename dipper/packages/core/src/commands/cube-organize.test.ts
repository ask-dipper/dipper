import { expect, it } from "bun:test";
import { mergeSections, organized } from "../cubes/organization.ts";
import type { CubeSection } from "../cubes/listed.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { repoWithModel, resetCube } from "../test/metric-repo.ts";
import { logOf } from "../test/client-repo.ts";

const fake = fakeCube(resetCube);
const section = { title: "Sales", sort: "manual", cubes: ["products", "orders"] };
const input = { version: "initial", sections: [section] };

it("keeps hidden sections in place across deletions and hidden cubes together across renames", () => {
  const a: CubeSection = { title: "A", sort: "manual", cubes: ["a"] };
  const hidden: CubeSection = { ...a, title: "Hidden", cubes: ["secret"] };
  const b: CubeSection = { ...a, title: "B", cubes: ["b", "private"] };
  const renamed = { ...b, title: "Revenue", cubes: ["b"], originalIndex: 1 };
  expect(mergeSections([a, hidden, b], [renamed], new Set(["a", "b"]))).toEqual([
    hidden,
    { ...b, title: "Revenue" },
  ]);
});

it("orders by visible title, drops hidden sections and keeps hidden memberships across edits", () => {
  const saved: CubeSection[] = [
    { title: "Hidden", sort: "manual", cubes: ["private"] },
    { title: "Sales", sort: "alphabetical", cubes: ["a", "secret", "z"] },
  ];
  const items = [{ name: "new" }, { name: "a", title: "Zebra" }, { name: "z", title: "apple" }];
  const shown = organized(items, saved);
  expect(shown.cubes.map((cube) => cube.name)).toEqual(["z", "a", "new"]);
  expect(shown.sections).toEqual([{ title: "Sales", sort: "alphabetical", cubes: ["z", "a"] }]);
  const edited: CubeSection[] = [{ title: "Sales", sort: "manual", cubes: ["z", "a"] }];
  const merged = mergeSections(saved, edited, new Set(["a", "z", "new"]));
  expect(merged).toEqual([
    { title: "Hidden", sort: "manual", cubes: ["private"] },
    { title: "Sales", sort: "manual", cubes: ["z", "secret", "a"] },
  ]);
  expect(organized(items, merged).sections).toEqual(edited);
  expect(organized(items, []).cubes).toEqual(items);
});

it("only developers organize the shared cube and metric lists, with stale edits refused", async () => {
  const repo = await repoWithModel();
  const dev = fake.as("omar@acme.com", repo);
  const admin = fake.as("maya@acme.com", repo);
  expect((await runCommand("cube.organize", input, admin)).ok).toBe(false);
  expect(await runCommand("cube.organize", input, dev)).toMatchObject({ ok: true });
  expect((await logOf(repo))[0]).toContain("omar@acme.com");
  expect(await runCommand("cube.list", {}, admin)).toMatchObject({
    result: {
      sections: [section],
      cubes: [{ name: "products" }, { name: "orders" }, { name: "calendar" }],
    },
  });
  expect(await runCommand("metric.list", {}, fake.as("sam@acme.com", repo))).toMatchObject({
    result: {
      metrics: [
        { name: "products.count", section: "Sales" },
        { name: "orders.count" },
        { name: "orders.cogs" },
      ],
    },
  });
  expect(await runCommand("cube.organize", input, dev)).toMatchObject({
    error: { code: "conflict" },
  });
});

it("refuses duplicate membership and cubes the developer cannot see", async () => {
  const dev = fake.as("omar@acme.com", await repoWithModel());
  for (const cubes of [["products", "products"], ["unknown"]]) {
    expect(
      await runCommand("cube.organize", { ...input, sections: [{ ...section, cubes }] }, dev),
    ).toMatchObject({ error: { code: "invalid_input" } });
  }
});
