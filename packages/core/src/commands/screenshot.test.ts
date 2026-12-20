import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const WEB = "http://127.0.0.1:5173";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

it("keeps unpublished custom drafts private and draws the published version by default", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const owner = "omar@acme.com";
  const app = "sales-lab";
  expect(await repo.run(owner, "app.custom.create", { app, title: "Sales Lab" })).toMatchObject({
    ok: true,
  });
  const draw = async (email: string, draft?: boolean) =>
    runCommand(
      "view.screenshot",
      { app, ...(draft === true ? { draft } : {}) },
      {
        ...repo.as(email),
        webUrl: WEB,
        capture: async (capture) => {
          captures.push(capture);
          return Promise.resolve(JPEG);
        },
      },
    );
  expect(await draw("sam@acme.com", true)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(await draw(owner)).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(captures).toEqual([]);
  expect(await repo.run(owner, "app.publish", { app, version: 1 })).toMatchObject({ ok: true });
  expect(await draw(owner)).toMatchObject({ ok: true });
  expect(captures[0]?.url).toBe(`${WEB}/apps/sales-lab?customCapture=published&as=omar%40acme.com`);
});

it("draws a dashboard's draft for an editor, and the published app by default", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const draw = async (email: string, draft?: boolean) =>
    runCommand(
      "view.screenshot",
      { app: "sales", ...(draft === true ? { draft } : {}) },
      {
        ...repo.as(email),
        webUrl: WEB,
        capture: async (capture) => {
          captures.push(capture);
          return Promise.resolve(JPEG);
        },
      },
    );
  expect(await draw("li@acme.com", true)).toMatchObject({
    ok: false,
    error: { code: "not_found", message: "Weekly sales has no draft." },
  });
  expect(
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      version: 0,
      ops: [{ op: "component.update", id: "orders", set: { title: "All orders" } }],
    }),
  ).toMatchObject({ ok: true });
  expect(await draw("li@acme.com", true)).toMatchObject({ ok: true });
  expect(await draw("li@acme.com")).toMatchObject({ ok: true });
  expect(captures.map(({ url }) => url)).toEqual([
    `${WEB}/apps/sales?summaryCached=1&as=li%40acme.com&summaryDraft=1`,
    `${WEB}/apps/sales?summaryCached=1&as=li%40acme.com`,
  ]);
});
