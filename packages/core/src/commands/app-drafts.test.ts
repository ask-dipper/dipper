// The shared draft of an app: creating, changing, undoing, and discarding it, and who may.
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import { fileAppDrafts } from "../apps/drafts/draft.ts";
import { runCommand } from "../registry.ts";
import { contextIn, failed, fileIn } from "./client-repo.ts";
import { draftsRepo, kpi, salesCube, SALES, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

const addTrend = {
  op: "component.add",
  component: kpi("trend", "Trend"),
};
const resizeOrders = { op: "layout.resize", id: "orders", w: 4 };

describe("app.edit", () => {
  it("marks the component a move names as changed, and not the ones it pushed out of the way", async () => {
    const moveMargin = { op: "layout.move", id: "margin", x: 0, y: 0 };
    const moved = await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [moveMargin] });
    // Orders went under Margin, with nothing of its own changed.
    expect(moved).toMatchObject({
      ok: true,
      result: {
        changed: ["margin"],
        app: { layout: [{ id: "margin" }, { id: "orders", at: { x: 0, y: 8 } }] },
      },
    });
    // Moved back to where the published app has it, nothing differs any more.
    const back = { op: "layout.move", id: "margin", x: 6, y: 0 };
    expect(
      await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [back] }),
    ).toMatchObject({ ok: true, result: { changed: [] } });
  });

  it("puts the ops in the app's draft, and leaves the published app as it is", async () => {
    const edited = await repo.run("omar@acme.com", "app.edit", {
      app: "sales",
      ops: [addTrend, resizeOrders],
    });
    expect(edited).toMatchObject({
      ok: true,
      result: {
        id: "sales",
        version: 1,
        published: true,
        changes: [
          { by: "omar@acme.com", at: "2026-11-18T14:00:00.000Z", summary: "add Trend" },
          { by: "omar@acme.com", summary: "resize Orders" },
        ],
        // A narrower component leaves room beside it, and the one there keeps its place.
        changed: ["orders", "trend"],
        drift: false,
        problems: [],
        app: {
          layout: [
            { id: "orders", at: { x: 0, y: 0, w: 4, h: 8 } },
            { id: "margin", at: { x: 6, y: 0, w: 6, h: 8 } },
            { id: "trend", at: { x: 0, y: 8, w: 4, h: 8 } },
          ],
        },
      },
    });
    expect(await fileIn(repo.repoDir)).toBe(SALES);
  });

  it("shows viewers the published app, and tells editors that a draft exists", async () => {
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    const seen = await repo.run("sam@acme.com", "app.get", { app: "sales" });
    expect(seen).toMatchObject({ ok: true, result: { layout: [{}, {}] } });
    expect(seen).not.toHaveProperty("result.layout.2");
    expect(seen).not.toHaveProperty("result.draft");
    const listed = await repo.run("sam@acme.com", "app.list", {});
    expect(listed).not.toHaveProperty("result.0.draft");
    const draft = {
      version: 1,
      changes: 1,
      updatedAt: "2026-11-18T14:00:00.000Z",
      published: true,
    };
    expect(await repo.run("li@acme.com", "app.get", { app: "sales" })).toMatchObject({
      result: { layout: [{}, {}], draft },
    });
    expect(await repo.run("li@acme.com", "app.list", {})).toMatchObject({
      result: [{ id: "sales", draft }],
    });
  });

  it("applies every op or none", async () => {
    const broken = { op: "component.remove", id: "nothing" };
    expect(
      await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend, broken] }),
    ).toEqual(failed("invalid_input", "There is no component nothing."));
    expect(await repo.drafts.get("sales")).toEqual({ version: 0, draft: undefined });
  });

  it("lands every change made at once through two stores on one drafts folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-drafts-"));
    const files = await draftsRepo(fake.cube, SALES, fileAppDrafts(dir));
    const other = fileAppDrafts(dir);
    const edits = await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const op = { op: "component.add", component: kpi(`k${String(i)}`, `KPI ${String(i)}`) };
        const context =
          i % 2 === 0 ? files.as("li@acme.com") : { ...files.as("omar@acme.com"), drafts: other };
        return runCommand("app.edit", { app: "sales", ops: [op] }, context);
      }),
    );
    expect(edits.map((envelope) => envelope.ok)).toEqual(Array.from({ length: 8 }, () => true));
    const { version, draft } = await other.get("sales");
    expect(version).toBe(8);
    expect(draft?.entries).toHaveLength(8);
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("keeps both editors' changes when they edit at once", async () => {
    const both = await Promise.all([
      repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] }),
      repo.run("omar@acme.com", "app.edit", {
        app: "sales",
        ops: [{ op: "component.update", id: "margin", set: { title: "Cost" } }],
      }),
    ]);
    expect(both.map((envelope) => envelope.ok)).toEqual([true, true]);
    const view = await repo.run("maya@acme.com", "app.draft.get", { app: "sales" });
    expect(view).toMatchObject({ result: { version: 2 } });
    expect(view).toHaveProperty("result.changes.length", 2);
  });

  it("links to the draft in the web app, in full when Dipper knows its web address", async () => {
    const edited = await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    expect(edited).toMatchObject({ ok: true, result: { path: "/apps/sales" } });
    expect(edited).not.toHaveProperty("result.url");
    const linked = await runCommand(
      "app.edit",
      { app: "sales", ops: [resizeOrders] },
      { ...repo.as("li@acme.com"), pagesUrl: "https://acme.dipper.example" },
    );
    expect(linked).toMatchObject({
      ok: true,
      result: { path: "/apps/sales", url: "https://acme.dipper.example/apps/sales" },
    });
  });

  it("refuses a change made against a version of the draft that changed since", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", version: 0, ops: [addTrend] });
    const stale = await repo.run("omar@acme.com", "app.edit", {
      app: "sales",
      version: 0,
      ops: [resizeOrders],
    });
    expect(stale).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(
      await repo.run("omar@acme.com", "app.edit", {
        app: "sales",
        version: 1,
        ops: [resizeOrders],
      }),
    ).toMatchObject({ ok: true, result: { version: 2 } });
  });

  it("never matches a version read from a draft that was discarded since", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await repo.run("li@acme.com", "app.discard", { app: "sales" });
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    expect(
      await repo.run("omar@acme.com", "app.edit", {
        app: "sales",
        version: 1,
        ops: [resizeOrders],
      }),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
  });

  it("says where drafts are missing a place to live", async () => {
    const context = contextIn(repo.repoDir, "li@acme.com", fake.cube);
    expect(await runCommand("app.edit", { app: "sales", ops: [addTrend] }, context)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});

describe("app.draft.undo", () => {
  it("takes one change out and keeps the rest", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend, resizeOrders] });
    const view = await repo.run("li@acme.com", "app.draft.get", { app: "sales" });
    expect(view).toMatchObject({ result: { changes: [{ summary: "add Trend" }, {}] } });
    const id = (await repo.drafts.get("sales")).draft?.entries[0]?.id;
    expect(
      await repo.run("omar@acme.com", "app.draft.undo", { app: "sales", change: id }),
    ).toMatchObject({
      ok: true,
      result: {
        version: 2,
        changes: [{ summary: "resize Orders" }],
        changed: ["orders"],
      },
    });
  });

  it("undoes the person's own last change when none is named", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [resizeOrders] });
    expect(await repo.run("li@acme.com", "app.draft.undo", { app: "sales" })).toMatchObject({
      ok: true,
      result: { changes: [{ summary: "resize Orders" }] },
    });
    expect(await repo.run("li@acme.com", "app.draft.undo", { app: "sales" })).toEqual(
      failed("not_found", "You have no change in this draft to undo."),
    );
  });

  it("refuses to undo a change a later one depends on", async () => {
    const dataset = { op: "dataset.add", name: "weekly", dataset: { measures: ["orders.count"] } };
    const uses = {
      op: "component.add",
      component: { id: "weekly", type: "table", dataset: "weekly" },
    };
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [dataset, uses] });
    const id = (await repo.drafts.get("sales")).draft?.entries[0]?.id;
    const undone = await repo.run("li@acme.com", "app.draft.undo", { app: "sales", change: id });
    expect(undone).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(undone).toHaveProperty(
      "error.message",
      expect.stringMatching(
        /^Undoing that would break a later change: .*Undo the later change first\.$/,
      ),
    );
    expect(
      await repo.run("li@acme.com", "app.draft.undo", { app: "sales", change: "nope" }),
    ).toEqual(failed("not_found", "The draft has no change nope."));
  });
});

describe("app.discard", () => {
  it("deletes the draft, and the published app stays", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    expect(await repo.run("omar@acme.com", "app.discard", { app: "sales" })).toEqual({
      ok: true,
      result: { app: "sales" },
    });
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toEqual(
      failed("not_found", "Weekly sales has no draft."),
    );
    expect(await repo.run("li@acme.com", "app.discard", { app: "sales" })).toEqual(
      failed("not_found", "Weekly sales has no draft."),
    );
    expect(await fileIn(repo.repoDir)).toBe(SALES);
  });

  it("refuses a draft that changed since the version the caller read, and keeps it", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [resizeOrders] });
    expect(
      await repo.run("li@acme.com", "app.discard", { app: "sales", version: 1 }),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "sales" })).toMatchObject({
      result: { version: 2, changes: [{}, {}] },
    });
    expect(await repo.run("li@acme.com", "app.discard", { app: "sales", version: 2 })).toEqual({
      ok: true,
      result: { app: "sales" },
    });
  });
});

describe("app.create", () => {
  it("starts a draft of a new app that only its owner and admins see", async () => {
    const created = await repo.run("ana@acme.com", "app.create", {
      app: "ads",
      title: "Ad spend",
    });
    expect(created).toMatchObject({
      ok: true,
      result: {
        id: "ads",
        published: false,
        app: { title: "Ad spend", owner: "ana@acme.com" },
        next: { command: "app.draft.get", input: { app: "ads" } },
      },
    });
    const totals = { op: "dataset.add", name: "totals", dataset: { measures: ["orders.count"] } };
    await repo.run("ana@acme.com", "app.edit", { app: "ads", ops: [totals, addTrend] });
    const listed = await repo.run("ana@acme.com", "app.list", {});
    expect(listed).toMatchObject({
      result: [{ id: "ads", draft: { published: false, changes: 2 } }],
    });
    expect(await repo.run("maya@acme.com", "app.draft.get", { app: "ads" })).toMatchObject({
      ok: true,
    });
    expect(await repo.run("li@acme.com", "app.draft.get", { app: "ads" })).toEqual(
      failed("not_found", "There is no app ads."),
    );
    const others = await repo.run("li@acme.com", "app.list", {});
    expect(others).toMatchObject({ result: [{ id: "sales" }] });
    expect(others).toHaveProperty("result.length", 1);
  });

  it("lists never-published apps after published ones and leaves them out of archives", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await repo.run("li@acme.com", "app.create", { app: "ads", title: "Ad spend" });
    expect(await repo.run("li@acme.com", "app.list", {})).toMatchObject({
      result: [
        { id: "sales", draft: { published: true } },
        { id: "ads", draft: { published: false } },
      ],
    });
    expect(await repo.run("li@acme.com", "app.list", { archived: true })).toMatchObject({
      result: [],
    });
  });

  it("links to the new draft in the web app, in full when Dipper knows its web address", async () => {
    const created = await repo.run("ana@acme.com", "app.create", { app: "ads", title: "Ads" });
    expect(created).toMatchObject({ ok: true, result: { path: "/apps/ads" } });
    expect(created).not.toHaveProperty("result.url");
    const linked = await runCommand(
      "app.create",
      { app: "notes", title: "Notes" },
      { ...repo.as("ana@acme.com"), pagesUrl: "https://acme.dipper.example" },
    );
    expect(linked).toMatchObject({
      ok: true,
      result: { path: "/apps/notes", url: "https://acme.dipper.example/apps/notes" },
    });
  });

  it("tells those who may read the draft that app.get finds no published app, only a draft", async () => {
    await repo.run("ana@acme.com", "app.create", { app: "ads", title: "Ad spend" });
    const onlyDraft = failed(
      "not_found",
      'App ads isn\'t published yet, and app.get reads only published apps. It exists as a draft: read it with app.draft.get {"app":"ads"}, and publish it with app.publish.',
    );
    expect(await repo.run("ana@acme.com", "app.get", { app: "ads" })).toEqual(onlyDraft);
    expect(await repo.run("maya@acme.com", "app.get", { app: "ads" })).toEqual(onlyDraft);
    // Someone the draft doesn't let see the app learns nothing of it.
    expect(await repo.run("li@acme.com", "app.get", { app: "ads" })).toEqual(
      failed("not_found", "There is no app ads."),
    );
    expect(await repo.run("sam@acme.com", "app.get", { app: "ads" })).toEqual(
      failed("not_found", "There is no app ads."),
    );
    expect(await repo.run("ana@acme.com", "app.get", { app: "nope" })).toEqual(
      failed("not_found", "There is no app nope."),
    );
  });

  it("refuses an id an app or a draft already has", async () => {
    const taken = failed("conflict", "There is already an app sales. Pick another id.");
    expect(await repo.run("ana@acme.com", "app.create", { app: "sales", title: "Mine" })).toEqual(
      taken,
    );
    await repo.run("ana@acme.com", "app.create", { app: "ads", title: "Ads" });
    expect(await repo.run("li@acme.com", "app.create", { app: "ads", title: "Ads" })).toMatchObject(
      { ok: false, error: { code: "conflict" } },
    );
    expect(
      await repo.run("sam@acme.com", "app.create", { app: "mine", title: "Mine" }),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("creates a blank document draft, edits its blocks, and refuses sketch+document", async () => {
    const created = await repo.run("ana@acme.com", "app.create", {
      app: "march-review",
      title: "March review",
      document: true,
    });
    expect(created).toMatchObject({
      ok: true,
      result: {
        id: "march-review",
        app: {
          icon: "file-text",
          document: { blocks: [{ id: "b1", type: "text", text: "" }] },
          layout: [],
        },
      },
    });
    const edited = await repo.run("ana@acme.com", "app.edit", {
      app: "march-review",
      ops: [
        { op: "document.block.update", id: "b1", set: { text: "Revenue rose in March." } },
        {
          op: "document.block.add",
          block: { id: "h1", type: "heading", text: "Outlook" },
        },
      ],
    });
    expect(edited).toMatchObject({
      ok: true,
      result: {
        app: {
          document: {
            blocks: [
              { id: "b1", type: "text", text: "Revenue rose in March." },
              { id: "h1", type: "heading", text: "Outlook" },
            ],
          },
        },
      },
    });
    expect(
      await repo.run("ana@acme.com", "app.create", {
        app: "both",
        title: "Both",
        sketch: true,
        document: true,
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
