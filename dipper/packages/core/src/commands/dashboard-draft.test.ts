import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

it("builds a dashboard directly in a draft and refuses retired sketch inputs", async () => {
  const repo = await draftsRepo(fake.cube);
  const app = "weekly";
  const run = async (name: string, input: object = {}) =>
    repo.run("li@acme.com", name, { app, ...input });
  const invalid = { ok: false, error: { code: "invalid_input" } };
  expect(await run("app.create", { title: "Weekly", sketch: true })).toMatchObject(invalid);
  expect(await run("app.create", { title: "Weekly" })).toMatchObject({ ok: true });
  const at = { x: 0, y: 0, w: 6, h: 8 };
  const edit = async (...ops: object[]) => run("app.edit", { version: 1, ops });
  expect(
    await edit({ op: "callout.add", callout: { id: "note", text: "Check this" } }),
  ).toMatchObject(invalid);
  expect(
    await edit({
      op: "component.add",
      component: { id: "rev", type: "kpi", title: "Sales", at, placeholder: {} },
    }),
  ).toMatchObject(invalid);
  const component = { id: "orders", type: "kpi", at, dataset: "totals", field: "orders.count" };
  expect(
    await edit(
      { op: "dataset.add", name: "totals", dataset: { measures: ["orders.count"] } },
      { op: "component.add", component },
    ),
  ).toMatchObject({ ok: true });
  expect(await run("app.draft.get")).toMatchObject({
    ok: true,
    result: { app: { layout: [component] } },
  });
  expect(await run("app.get")).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await run("app.publish", { version: 2 })).toMatchObject({ ok: true });
  expect(await run("app.get")).toMatchObject({ ok: true, result: { layout: [component] } });
});
