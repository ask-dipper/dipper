// Publishing an app's draft, after the published file changed under it too, and the history and
// restore that follow from the commits publish makes.
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "vitest";
import { git } from "../repo/git.ts";
import { failed, fileIn, logOf } from "./client-repo.ts";
import {
  addTrend,
  commitOutside,
  draftsRepo,
  retitleMargin,
  salesCube,
  SALES,
  type DraftsRepo,
} from "../test/drafts-repo.ts";

const Commits = Type.Array(Type.Object({ commit: Type.String(), message: Type.String() }));

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
});

it("copies the published definition to a private draft owned by the editor", async () => {
  const copyRepo = await draftsRepo(fake.cube);
  const input = { from: "sales", app: "sales-wholesale", title: "Wholesale sales" };
  const copy = await copyRepo.run("omar@acme.com", "app.copy", input);
  expect(copy).toMatchObject({
    ok: true,
    result: {
      published: false,
      path: "/apps/sales-wholesale",
      app: {
        id: input.app,
        title: input.title,
        owner: "omar@acme.com",
        datasets: { totals: { measures: ["orders.count", "orders.cogs"] } },
        layout: [{ id: "orders" }, { id: "margin" }],
      },
    },
  });
  if (!copy.ok) {
    throw new Error("Expected the copy to succeed.");
  }
  expect(copy.result).not.toHaveProperty("app.access");
  await expect(fileIn(copyRepo.repoDir)).resolves.toBe(SALES);
  await expect(
    copyRepo.run("li@acme.com", "app.draft.get", { app: input.app }),
  ).resolves.toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  await expect(copyRepo.run("omar@acme.com", "app.copy", input)).resolves.toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
});

it("keeps a hidden source private when another editor asks for a copy", async () => {
  const copyRepo = await draftsRepo(fake.cube);
  const input = { from: "sales", app: "sales-wholesale", title: "Wholesale sales" };
  await expect(copyRepo.run("ana@acme.com", "app.copy", input)).resolves.toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  await expect(copyRepo.drafts.get(input.app)).resolves.toHaveProperty("draft", undefined);
});

describe("app.publish", () => {
  it("commits the draft as the publisher, with a message from its changes, and keeps comments", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const published = await repo.run("maya@acme.com", "app.publish", { app: "sales" });
    expect(published).toMatchObject({
      ok: true,
      result: {
        message: "Weekly sales: add Revenue trend, change Margin",
        app: {
          id: "sales",
          updatedBy: "maya@acme.com",
          components: ["Orders", "Cost of goods", "Revenue trend"],
        },
      },
    });
    expect(published).not.toHaveProperty("result.app.draft");
    await expect(logOf(repo.repoDir)).resolves.toEqual([
      "maya@acme.com: Weekly sales: add Revenue trend, change Margin",
      "setup@acme.com: Start",
    ]);
    await expect(fileIn(repo.repoDir)).resolves.toBe(
      `${SALES.replace("title: Margin,", "title: Cost of goods,")}  - {
      id: trend,
      type: kpi,
      at: { x: 0, y: 8, w: 4, h: 8 },
      title: Revenue trend,
      dataset: totals,
      field: orders.count,
    }
`,
    );
    await expect(git(repo.repoDir, ["status", "--porcelain"])).resolves.toBe("");
    await expect(repo.drafts.get("sales")).resolves.toMatchObject({ draft: undefined });
  });

  it("refuses a draft with problems, and lists them", async () => {
    fake.members.set("finance", []);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toEqual(
      failed("invalid_input", "The draft can't be published: orders.cogs isn't in the Cube model."),
    );
    await expect(fileIn(repo.repoDir)).resolves.toBe(SALES);
  });

  it("refuses a draft that leaves a component too short to draw, from before sizes were checked", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    const { version, draft } = await repo.drafts.get("sales");
    const [first] = draft?.entries ?? [];
    if (draft === undefined || first === undefined) {
      throw new Error("No draft.");
    }
    const squeezed = { op: "layout.resize", id: "orders", h: 4 } as const;
    const entries = [...draft.entries, { ...first, id: "old", op: squeezed }];
    await repo.drafts.update("sales", version, { ...draft, entries });
    // The draft still opens, says what is wrong, and takes the change that fixes it.
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      {
        result: {
          problems: [
            "orders is 4 high, and needs an h of at least 8: set it with { op: layout.resize, id: orders, h: 8 }.",
          ],
        },
      },
    );
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toEqual(
      failed(
        "invalid_input",
        "The draft can't be published: orders is 4 high, and needs an h of at least 8: set it with { op: layout.resize, id: orders, h: 8 }.",
      ),
    );
    const taller = { op: "layout.resize", id: "orders", h: 8 };
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [taller] });
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toMatchObject({
      ok: true,
    });
  });

  it("refuses a new change that would be too small to draw", async () => {
    const squeezed = { op: "layout.resize", id: "orders", w: 1 };
    await expect(
      repo.run("li@acme.com", "app.edit", { app: "sales", ops: [squeezed] }),
    ).resolves.toEqual(
      failed(
        "invalid_input",
        "That would be too small to draw: orders is 1 wide, and needs a w of at least 2: set it with { op: layout.resize, id: orders, w: 2 }.",
      ),
    );
  });

  it("publishes a new app into its own folder", async () => {
    await repo.run("li@acme.com", "app.create", { app: "margins", title: "Margins" });
    const totals = { op: "dataset.add", name: "totals", dataset: { measures: ["orders.count"] } };
    await repo.run("li@acme.com", "app.edit", { app: "margins", ops: [totals, addTrend] });
    await expect(repo.run("li@acme.com", "app.publish", { app: "margins" })).resolves.toMatchObject(
      {
        ok: true,
        result: { message: "Margins: create the app, add dataset totals, add Revenue trend" },
      },
    );
    await expect(readFile(join(repo.repoDir, "apps", "margins", "app.yaml"), "utf8")).resolves.toBe(
      `id: margins
title: Margins
owner: li@acme.com
layout:
  - {
      id: trend,
      type: kpi,
      at: { x: 0, y: 0, w: 4, h: 8 },
      title: Revenue trend,
      dataset: totals,
      field: orders.count,
    }
datasets:
  totals:
    measures:
      - orders.count
`,
    );
    await expect(repo.run("li@acme.com", "app.get", { app: "margins" })).resolves.toMatchObject({
      ok: true,
      result: { title: "Margins" },
    });
  });

  it("leaves nothing behind when git refuses a new app's first commit", async () => {
    const hook = join(repo.repoDir, ".git", "hooks", "pre-commit");
    await writeFile(hook, "#!/bin/sh\nexit 1\n");
    await chmod(hook, 0o755);
    await repo.run("li@acme.com", "app.create", { app: "margins", title: "Margins" });
    await expect(repo.run("li@acme.com", "app.publish", { app: "margins" })).resolves.toEqual(
      failed(
        "upstream",
        "Git couldn't commit the change to apps/margins/app.yaml, so Dipper undid it.",
      ),
    );
    await expect(git(repo.repoDir, ["status", "--porcelain"])).resolves.toBe("");
    await expect(repo.drafts.get("margins")).resolves.toHaveProperty("draft.app", "margins");
  });
});

describe("drift", () => {
  it("says the file changed outside the draft, then publishes the draft over it", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    await commitOutside(repo.repoDir, SALES.replace("title: Orders,", "title: Order count,"));
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      { result: { drift: true, problems: [] } },
    );
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toMatchObject({
      ok: true,
    });
    const text = await fileIn(repo.repoDir);
    expect(text).toContain("title: Orders,");
    expect(text).not.toContain("title: Order count,");
    expect(text).toContain("title: Cost of goods,");
  });

  it("keeps a rename made while the draft was open, which isn't drift", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    await expect(
      repo.run("li@acme.com", "app.set", { app: "sales", title: "Weekly sales" }),
    ).resolves.toMatchObject({ ok: true });
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      { result: { drift: false, app: { title: "Weekly sales" } } },
    );
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toMatchObject({
      ok: true,
    });
    const text = await fileIn(repo.repoDir);
    expect(text).toContain("title: Weekly sales");
    expect(text).toContain("title: Cost of goods,");
  });

  it("moves a draft with no changes left onto the newer file", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    await repo.run("li@acme.com", "app.draft.undo", { app: "sales" });
    const outside = SALES.replace("title: Orders,", "title: Order count,");
    await commitOutside(repo.repoDir, outside);
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      { result: { drift: false } },
    );
  });
});

describe("app.history and app.restore_version", () => {
  /** Publishes one change and returns the commits, newest first. */
  async function published(): Promise<{ commit: string; message: string }[]> {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [retitleMargin] });
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    const history = await repo.run("sam@acme.com", "app.history", { app: "sales" });
    expect(history).toMatchObject({
      ok: true,
      result: [
        { by: "li@acme.com", message: "Weekly sales: change Margin" },
        { by: "setup@acme.com", message: "Start" },
      ],
    });
    return Value.Parse(Commits, history.ok ? history.result : []);
  }

  it("lists each publish, for anyone who sees the app", async () => {
    await published();
    await expect(repo.run("ana@acme.com", "app.history", { app: "sales" })).resolves.toEqual(
      failed("not_found", "There is no app sales."),
    );
  });

  it("puts an earlier version into an empty draft, to publish like any change", async () => {
    const [, start] = await published();
    const restored = await repo.run("li@acme.com", "app.restore_version", {
      app: "sales",
      commit: start?.commit,
    });
    expect(restored).toMatchObject({
      ok: true,
      result: {
        changes: [{ summary: `restore the version from ${String(start?.commit.slice(0, 7))}` }],
      },
    });
    await repo.run("li@acme.com", "app.publish", { app: "sales" });
    await expect(fileIn(repo.repoDir)).resolves.toBe(SALES);
  });

  it("publishes a restore over a published file that changed since, like any draft", async () => {
    const [, start] = await published();
    await repo.run("li@acme.com", "app.restore_version", { app: "sales", commit: start?.commit });
    const later = (await fileIn(repo.repoDir)).replace("title: Orders,", "title: Order count,");
    await commitOutside(repo.repoDir, later);
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      { result: { drift: true, problems: [] } },
    );
    await expect(repo.run("li@acme.com", "app.publish", { app: "sales" })).resolves.toMatchObject({
      ok: true,
    });
    await expect(fileIn(repo.repoDir)).resolves.toContain("title: Orders,");
  });

  it("asks before it replaces a draft's changes", async () => {
    const [, start] = await published();
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    const input = { app: "sales", commit: start?.commit };
    const asked = await repo.run("li@acme.com", "app.restore_version", input);
    expect(asked).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(asked).toHaveProperty("error.message", expect.stringContaining("replace: true"));
    await expect(
      repo.run("li@acme.com", "app.restore_version", { ...input, replace: true }),
    ).resolves.toMatchObject({ ok: true, result: { changes: [{ commit: start?.commit }] } });
    await expect(
      repo.run("li@acme.com", "app.restore_version", { app: "sales", commit: "abcdef0" }),
    ).resolves.toEqual(failed("not_found", "The app sales has no version at abcdef0."));
  });

  it("refuses to replace a draft that changed since the version the caller read", async () => {
    const [, start] = await published();
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [addTrend] });
    const seen = await repo.run("li@acme.com", "app.draft.get", { app: "sales" });
    const version: unknown = seen.ok ? Reflect.get(Object(seen.result), "version") : undefined;
    const resize = { op: "layout.resize", id: "orders", w: 4 };
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [resize] });
    const input = { app: "sales", commit: start?.commit, replace: true };
    await expect(
      repo.run("li@acme.com", "app.restore_version", { ...input, version }),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    await expect(repo.run("li@acme.com", "app.draft.get", { app: "sales" })).resolves.toMatchObject(
      { result: { changes: [{ by: "li@acme.com" }, { by: "li@acme.com" }] } },
    );
  });
});
