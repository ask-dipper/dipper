import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { salesCube } from "../test/drafts-repo.ts";
import { libraryFixture } from "../test/library.ts";

const fake = salesCube();
describe("Discover", () => {
  it("lists a workspace app a reader receives without a group, then removes it after revocation", async () => {
    const { call } = await libraryFixture();
    expect(await call("li", "app.workbook.create", { app: "recap", title: "Recap" })).toMatchObject(
      { ok: true },
    );
    const target = { id: "app:recap" };
    const set = async (visibility: string) =>
      call("li", "app.set", { app: "recap", visibility, groups: [] }, { cube: fake.cube });
    expect(await set("workspace")).toMatchObject({ ok: true });
    expect(
      await call("ana", "catalogue.list", { category: "Apps", library: "Workspace" }),
    ).toMatchObject({ result: [target] });
    expect(await call("ana", "catalogue.save", { ...target, saved: true })).toMatchObject({
      ok: true,
    });
    expect(await set("restricted")).toMatchObject({ ok: true });
    expect(await call("ana", "catalogue.list", { library: "Saved for later" })).toEqual({
      ok: true,
      result: [],
    });
    expect(await call("ana", "catalogue.get", target)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
  it("keeps saves private across new contexts, without setup, then forgets just the bookmark", async () => {
    const { call, as } = await libraryFixture();
    const id = "skill:my-data";
    const saved = { library: "Saved for later" };
    expect(await call("li", "catalogue.list", saved)).toEqual({ ok: true, result: [] });
    expect(await call("li", "catalogue.save", { id, saved: true })).toMatchObject({
      ok: true,
      result: { saved: true },
    });
    expect(await call("li", "catalogue.list", saved, { surface: { name: "chat" } })).toMatchObject({
      ok: true,
      result: [{ id, saved: true, author: "Dipper" }],
    });
    expect(await call("sam", "catalogue.list", saved)).toEqual({ ok: true, result: [] });
    expect(await call("li", "catalogue.save", { id, saved: false })).toMatchObject({
      ok: true,
    });
    expect(await call("li", "catalogue.list", saved)).toEqual({ ok: true, result: [] });
    expect(await as("li").routines?.list({ owner: "li@acme.com" })).toEqual([]);
  });
  it("authorizes listing, search, detail and saves afresh after a group loses access", async () => {
    const { call, repoDir } = await libraryFixture();
    const dir = join(repoDir, "skills", "review-finance");
    await mkdir(dir, { recursive: true });
    const setGroup = async (group: string) =>
      writeFile(
        join(dir, "SKILL.md"),
        `---
name: review-finance
description: Compare private estimates.
access: { groups: [${group}] }
---
Check the estimate.`,
      );
    await setGroup("finance");
    const id = "skill:review-finance";
    const input = { category: "Skills", text: "PRIVATE estimates" };
    expect(await call("li", "catalogue.list", input)).toMatchObject({
      ok: true,
      result: [{ id, author: "Workspace" }],
    });
    expect(await call("ana", "catalogue.list", input)).toEqual({ ok: true, result: [] });
    expect(await call("li", "catalogue.save", { id, saved: true })).toMatchObject({
      ok: true,
    });
    await setGroup("marketing");
    expect(await call("li", "catalogue.list", { library: "Saved for later" })).toEqual({
      ok: true,
      result: [],
    });
    const hidden = { ok: false, error: { code: "not_found" } };
    expect(await call("li", "catalogue.get", { id })).toMatchObject(hidden);
    expect(await call("li", "catalogue.save", { id, saved: true })).toMatchObject(hidden);
    expect(await call("ana", "catalogue.get", { id })).toMatchObject({
      ok: true,
      result: { method: "Check the estimate.", saved: false },
    });
  });
  it("keeps identity when an app title changes, and exposes no restricted item to other readers", async () => {
    const { call } = await libraryFixture();
    const id = "app:sales";
    expect(
      await call("li", "catalogue.list", { library: "Mine", text: "weekly sales" }),
    ).toMatchObject({ ok: true, result: [{ id }] });
    expect(await call("sam", "catalogue.get", { id })).toMatchObject({
      ok: true,
      result: { id },
    });
    expect(await call("ana", "catalogue.get", { id })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await call("li", "app.set", { app: "sales", title: "New title" })).toMatchObject({
      ok: true,
    });
    expect(await call("li", "catalogue.get", { id })).toMatchObject({
      ok: true,
      result: { id, title: "New title" },
    });
  });
});
