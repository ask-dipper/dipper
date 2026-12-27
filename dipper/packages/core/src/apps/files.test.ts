// The catalog, hub tabs and lineage all list the same active apps (concept/apps.md#archive).
import { expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visibleMeta } from "../cube/request.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import { buildConsumers } from "../lineage/consumers.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
import { visibleAppFiles, visibleApps } from "./files.ts";

const fake = salesCube();
const editor = "li@acme.com";
const viewer = "sam@acme.com";

it("omits missing, invalid and hidden files and returns the YAML it authorized", async () => {
  const repo = await draftsRepo(fake.cube);
  const text = "id: shared\ntitle: Shared\naccess: { visibility: workspace }\nlayout: []\n";
  for (const id of ["shared", "wrong-folder"]) {
    await mkdir(join(repo.repoDir, "apps", id));
    await writeFile(join(repo.repoDir, "apps", id, "app.yaml"), text);
  }
  const only = new Set(["sales", "shared", "wrong-folder", "missing"]);
  expect(await visibleAppFiles(repo.as("ana@acme.com"), { only })).toMatchObject([
    { app: { id: "shared" }, text },
  ]);
  expect((await visibleApps(repo.as(viewer))).map(({ id }) => id)).toEqual(["sales", "shared"]);
  expect(await visibleApps(repo.as(viewer), { only: new Set() })).toEqual([]);
});

it("stops listing an archived app and its Home widgets until the editor restores it", async () => {
  const repo = await draftsRepo(fake.cube);
  const homeDesks = memoryHomeDesks();
  const context = { ...repo.as(viewer), homeDesks };
  const layout = initialLayout([], []);
  await homeDesks.save(viewer, 0, {
    layout: {
      ...layout,
      items: [
        { id: "kpi", kind: "component", app: "sales", component: "orders", x: 0, y: 0, w: 4, h: 4 },
      ],
    },
    pins: [],
    chosen: true,
  });
  const meta = await visibleMeta(context);
  const consumers = async () => (await buildConsumers(context, meta, [])).nodes.map(({ id }) => id);
  const shown = ["consumer:app:sales", "consumer:home"];
  expect(await consumers()).toEqual(shown);
  expect(await repo.run(editor, "app.set", { app: "sales", archived: true })).toMatchObject({
    ok: true,
  });
  expect(await consumers()).toEqual([]);
  expect(await repo.run(viewer, "app.list", {})).toMatchObject({ result: [] });
  expect(await repo.run(viewer, "home.widget.list", {})).toMatchObject({ result: [] });
  expect(await repo.run(viewer, "app.list", { archived: true })).toMatchObject({
    error: { code: "forbidden" },
  });
  expect(await repo.run(editor, "app.list", { archived: true })).toMatchObject({
    result: [{ id: "sales" }],
  });
  expect(await repo.run(editor, "app.set", { app: "sales", archived: false })).toMatchObject({
    ok: true,
  });
  expect(await consumers()).toEqual(shown);
});
