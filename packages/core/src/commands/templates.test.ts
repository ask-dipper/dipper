import { SALES } from "./client-repo.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { CreatedApp } from "../apps/drafts/schema.ts";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { Listing } from "../discover/schema.ts";

import { salesCube } from "../test/drafts-repo.ts";
const fake = salesCube();
const id = "template:trading";
it("turns only layout and date choice into an editable private draft, with normal review and publishing", async () => {
  const { call } = await libraryFixture(true);
  expect(await call("sam", "template.get", { id })).toMatchObject({
    ok: true,
    result: { canUse: false },
  });
  expect(await call("sam", "template.use", { id, days: 7 })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  const draft = answer(CreatedApp, await call("li", "template.use", { id, days: 7 }));
  expect(draft).toMatchObject({
    published: false,
    problems: [],
    app: { owner: "li@acme.com", sketch: true, inputs: { range: { default: { count: 7 } } } },
  });
  expect(draft.app?.layout).toHaveLength(5);
  expect(draft.app?.access).toBeUndefined();
  expect(draft.app?.datasets).toBeUndefined();
  expect(JSON.stringify(draft)).not.toMatch(/sample|verified|note:|rows|\$[0-9]/iu);
  const app = draft.id;
  expect(await call("ana", "app.draft.get", { app })).toMatchObject({ ok: false });
  expect(await call("li", "catalogue.list", { library: "In progress" })).toMatchObject({
    ok: true,
    result: [{ id: `app:${app}`, path: draft.path }],
  });
  expect(
    await call(
      "li",
      "app.edit",
      {
        app,
        version: draft.version,
        ops: [{ op: "component.update", id: "metric1", set: { title: "Current sales" } }],
      },
      { surface: { name: "chat" } },
    ),
  ).toMatchObject({ ok: true });
  expect(await call("li", "app.publish", { app, version: draft.version })).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  const published = await call(
    "li",
    "app.publish",
    { app, version: draft.version + 1 },
    { cube: fake.cube },
  );
  if (!published.ok) {
    throw new Error(published.error.message);
  }
  expect(published.ok).toBe(true);
  expect(await call("sam", "app.get", { app })).toMatchObject({ ok: false });
});
it("makes scratch and source templates private, reviews before sharing, and never mutates a source", async () => {
  const { repoDir, call } = await libraryFixture();
  const original = async () => readFile(join(repoDir, "apps", "sales", "app.yaml"), "utf8");
  const before = await original();
  const input = { title: "Store pulse", from: "sales" };
  expect(await call("ana", "template.create", input)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect(await call("sam", "template.create", input)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  const scratch = answer(
    Listing,
    await call("li", "template.create", {
      title: "New dashboard",
      metrics: ["Orders", "Customers"],
    }),
  );
  expect(scratch.audience).toBe("Only you");
  const created = answer(Listing, await call("li", "template.create", input));
  const target = { id: created.id };
  expect(await call("ana", "template.get", target)).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  const share = { ...target, shared: true, version: 1 };
  expect(await call("ana", "template.share", share)).toMatchObject({ ok: false });
  expect(await call("li", "template.share", share)).toMatchObject({ ok: true });
  expect(await call("li", "template.share", share)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  const draft = answer(CreatedApp, await call("ana", "template.use", { ...target, days: 28 }));
  expect(draft.app?.layout).toMatchObject([{ type: "kpi", at: { x: 0, w: 12 }, placeholder: {} }]);
  expect(JSON.stringify(draft)).not.toMatch(/finance|cogs|li@acme|note:|verified/u);
  expect(await original()).toBe(before);
  expect(await call("li", "template.share", { ...share, version: 2, shared: false })).toMatchObject(
    { ok: true },
  );
  expect(await call("ana", "template.use", { ...target, days: 28 })).toMatchObject({ ok: false });
  expect(await call("ana", "app.draft.get", { app: draft.id })).toMatchObject({ ok: true });
});

it("excludes restricted labels, markup, links and original identifiers even after a template is shared", async () => {
  const { call, repoDir } = await libraryFixture();
  const layout = SALES.replace(
    "id: orders,",
    "id: secret_indicator, title: Sensitive label, requires: [marketing],",
  );
  const prose =
    '  - {id: private_card, type: markdown, text: "Review [internal](note:private)", at: {x: 0, y: 8, w: 12, h: 5}}\n';
  await writeFile(join(repoDir, "apps", "sales", "app.yaml"), layout + prose);
  const created = answer(
    Listing,
    await call("li", "template.create", { title: "Layout only", from: "sales" }),
  );
  const target = { id: created.id };
  expect(await call("li", "template.share", { ...target, shared: true, version: 1 })).toMatchObject(
    { ok: true },
  );
  const view = await call("ana", "template.get", target);
  expect(view).toMatchObject({
    result: {
      layout: [
        { type: "kpi", title: "Metric 1", placeholder: {} },
        { type: "markdown", text: "Add text here." },
      ],
    },
  });
  const draft = answer(CreatedApp, await call("ana", "template.use", { ...target, days: 7 }));
  for (const item of [view, draft]) {
    expect(JSON.stringify(item)).not.toMatch(
      /secret_indicator|Sensitive label|marketing|private_card|internal|note:private|orders.count/u,
    );
  }
});
