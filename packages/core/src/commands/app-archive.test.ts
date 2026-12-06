// Archive and Restore from the settings menu, and what app.list and app.get say about each app.
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeEach, describe, expect, it } from "vitest";
import { AppSummary } from "@dipper/contracts";
import { runCommand } from "../registry.ts";
import { clientRepo, failed, fileIn, logOf, NOW, SALES } from "./client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";

const fake = salesCube();

beforeEach(() => {
  fake.members.delete("marketing");
});

const Listed = Type.Object({ result: Type.Array(AppSummary) });

const contextAs = fake.as;

describe("app.set with archived", () => {
  it("archives with who and when, and restores by removing them", async () => {
    const repoDir = await clientRepo(true);
    const omar = contextAs("omar@acme.com", repoDir);
    const archived = { by: "omar@acme.com", at: NOW };
    await expect(
      runCommand("app.set", { app: "sales", archived: true }, omar),
    ).resolves.toMatchObject({
      ok: true,
      result: { id: "sales", archived, can: { edit: false, archive: false, restore: true } },
    });
    await expect(fileIn(repoDir)).resolves.toBe(
      SALES.replace("li@acme.com\n", `li@acme.com\narchived: { by: omar@acme.com, at: ${NOW} }\n`),
    );
    const restored = await runCommand("app.set", { app: "sales", archived: false }, omar);
    expect(restored).toMatchObject({ ok: true, result: { can: { archive: true } } });
    expect(restored).not.toHaveProperty("result.archived");
    await expect(fileIn(repoDir)).resolves.toBe(SALES);
    await expect(logOf(repoDir)).resolves.toEqual([
      'omar@acme.com: Restore app "Weekly sales"',
      'omar@acme.com: Archive app "Weekly sales"',
      "setup@acme.com: Start",
    ]);
  });

  it("hides an archived app from the list, except under archived for editors", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    const sam = contextAs("sam@acme.com", repoDir);
    await expect(runCommand("app.list", { archived: true }, li)).resolves.toEqual({
      ok: true,
      result: [],
    });
    await runCommand("app.set", { app: "sales", archived: true }, li);
    await expect(runCommand("app.list", {}, li)).resolves.toEqual({ ok: true, result: [] });
    await expect(runCommand("app.list", {}, sam)).resolves.toEqual({ ok: true, result: [] });
    await expect(runCommand("app.list", { archived: true }, li)).resolves.toMatchObject({
      ok: true,
      result: [{ id: "sales", archived: { by: "li@acme.com", at: NOW }, can: { restore: true } }],
    });
    await expect(runCommand("app.list", { archived: true }, sam)).resolves.toEqual(
      failed("forbidden", "Only editors see archived apps."),
    );
    await expect(
      runCommand("app.list", { archived: true }, contextAs("ana@acme.com", repoDir)),
    ).resolves.toEqual({ ok: true, result: [] });
    await expect(runCommand("discover", { text: "sales" }, li)).resolves.toMatchObject({
      ok: true,
      result: { apps: [] },
    });
  });

  it("opens an archived app as a notice, and as missing for anyone who couldn't see it", async () => {
    const repoDir = await clientRepo(false);
    await runCommand(
      "app.set",
      { app: "sales", archived: true },
      contextAs("li@acme.com", repoDir),
    );
    const nothing = {
      edit: false,
      setVisibility: false,
      setOwner: false,
      lock: false,
      archive: false,
      restore: false,
    };
    const notice = { id: "sales", title: "Weekly sales", archived: { by: "li@acme.com", at: NOW } };
    await expect(
      runCommand("app.get", { app: "sales" }, contextAs("sam@acme.com", repoDir)),
    ).resolves.toEqual({ ok: true, result: { ...notice, can: nothing } });
    await expect(
      runCommand("app.get", { app: "sales" }, contextAs("omar@acme.com", repoDir)),
    ).resolves.toEqual({ ok: true, result: { ...notice, can: { ...nothing, restore: true } } });
    const missing = failed("not_found", "There is no app sales.");
    const ana = contextAs("ana@acme.com", repoDir);
    await expect(runCommand("app.get", { app: "sales" }, ana)).resolves.toEqual(missing);
    await expect(runCommand("app.get", { app: "nope" }, ana)).resolves.toEqual(
      failed("not_found", "There is no app nope."),
    );
    await expect(runCommand("app.set", { app: "sales", archived: false }, ana)).resolves.toEqual(
      missing,
    );
  });

  it("runs nothing on an archived app, and changes nothing but its restore", async () => {
    const repoDir = await clientRepo(false);
    const li = contextAs("li@acme.com", repoDir);
    await runCommand("app.set", { app: "sales", archived: true }, li);
    const archived = failed("archived", "The app sales was archived by li@acme.com.");
    await expect(
      runCommand("dataset.run", { app: "sales", dataset: "totals" }, li),
    ).resolves.toEqual(archived);
    await expect(
      runCommand(
        "dataset.run",
        { app: "sales", dataset: "totals" },
        contextAs("ana@acme.com", repoDir),
      ),
    ).resolves.toEqual(failed("not_found", "There is no app sales."));
    for (const [command, input] of [
      ["app.set", { title: "Sales" }],
      ["app.set", { locked: true }],
      ["app.set", { archived: true }],
    ] as const) {
      await expect(runCommand(command, { app: "sales", ...input }, li)).resolves.toEqual(archived);
    }
  });
});

describe("app.list and app.get", () => {
  it("says who sees each app, when it changed, and what the person may do", async () => {
    const repoDir = await clientRepo(true);
    const listed = await runCommand("app.list", {}, contextAs("sam@acme.com", repoDir));
    const [{ createdAt, updatedAt, ...sales } = { createdAt: "", updatedAt: "" }] = Value.Parse(
      Listed,
      listed,
    ).result;
    expect(sales).toEqual({
      id: "sales",
      title: "Weekly sales",
      visibility: "restricted",
      groups: ["finance"],
      owner: "li@acme.com",
      locked: false,
      components: [],
      updatedBy: "Setup",
      can: {
        edit: false,
        setVisibility: false,
        setOwner: false,
        lock: false,
        archive: false,
        restore: false,
      },
    });
    expect(updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:]{8}\.000Z$/);
    // The app's file has one commit, so it was made when it last changed.
    expect(createdAt).toBe(updatedAt);
    await expect(
      runCommand("app.list", {}, contextAs("maya@acme.com", repoDir)),
    ).resolves.toMatchObject({
      result: [{ can: { edit: true, setOwner: true, lock: true, archive: true } }],
    });
  });

  it("lists the titles of the app's components that have one, so search finds it by them", async () => {
    const titled = SALES.replace(
      "  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: orders.count }",
      [
        "  - { id: orders, title: Orders this week, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }",
        "  - { id: count, type: kpi, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }",
        "  - { id: rows, title: Every order, type: table, at: { x: 0, y: 8, w: 12, h: 12 }, dataset: totals }",
      ].join("\n"),
    );
    const repoDir = await clientRepo(false, titled);
    await expect(
      runCommand("app.list", {}, contextAs("sam@acme.com", repoDir)),
    ).resolves.toMatchObject({
      result: [{ id: "sales", components: ["Orders this week", "Every order"] }],
    });
  });

  it("returns an app's definition with what the person may do", async () => {
    const repoDir = await clientRepo(false);
    await expect(
      runCommand("app.get", { app: "sales" }, contextAs("li@acme.com", repoDir)),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        id: "sales",
        owner: "li@acme.com",
        layout: [{ id: "orders", at: { w: 12 } }],
        can: { edit: true, setVisibility: true, setOwner: false, lock: true, archive: true },
      },
    });
  });
});
