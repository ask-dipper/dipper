// Model edits on a dimension-only lookup cube with the hidden key Dipper writes first.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";

const LOOKUP = `cubes:
  - name: lookup
    sql_table: dim_lookup
    dimensions:
      - name: id
        sql: id
        type: number
        primary_key: true
        public: false
      - name: label
        sql: label
        type: string
      - name: region
        sql: region
        type: string
    segments:
      - name: active
        sql: "{CUBE}.is_active"
`;

const fake = fakeCube(resetCube);

async function lookup() {
  const repoDir = await repoWithModel();
  const file = join(repoDir, "model", "cubes", "lookup.yml");
  await writeFile(file, LOOKUP);
  fake.members
    .get("everyone")
    ?.push(
      { name: "places.label", kind: "dimension" },
      { name: "lookup.label", kind: "dimension" },
      { name: "lookup.region", kind: "dimension" },
      { name: "lookup.current", kind: "segment" },
    );
  fake.replies.push({ annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] });
  return { who: authorIn(fake, "omar@acme.com", repoDir), file };
}

it("renames a lookup cube after querying a public dimension under the new name", async () => {
  const { who, file } = await lookup();
  await expect(
    runCommand("model.rename", { kind: "cube", name: "lookup", to: "places" }, who),
  ).resolves.toMatchObject({ ok: true });
  expect(fake.queries).toMatchObject([{ dimensions: ["places.label"], limit: 1 }]);
  await expect(readFile(file, "utf8")).resolves.toContain("name: places");
});

it("removes a lookup dimension after querying a remaining public dimension", async () => {
  const { who, file } = await lookup();
  await expect(
    runCommand("dimension.remove", { dimension: "lookup.label" }, who),
  ).resolves.toMatchObject({
    ok: true,
  });
  expect(fake.queries).toMatchObject([{ dimensions: ["lookup.region"], limit: 1 }]);
  await expect(readFile(file, "utf8")).resolves.not.toContain("name: label");
});

it("checks a renamed lookup segment over a public dimension", async () => {
  const { who } = await lookup();
  await expect(
    runCommand("model.rename", { kind: "segment", name: "lookup.active", to: "current" }, who),
  ).resolves.toMatchObject({ ok: true });
  expect(fake.queries).toMatchObject([
    { dimensions: ["lookup.label"], segments: ["lookup.current"], limit: 1 },
  ]);
});
