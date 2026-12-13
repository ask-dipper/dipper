import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { libraryFixture } from "../test/library.ts";

describe("Discover", () => {
  it("keeps saves private across new contexts, without setup, then forgets just the bookmark", async () => {
    const { call, as } = await libraryFixture();
    const id = "skill:my-data";
    const saved = { library: "Saved for later" };
    await expect(call("li", "catalogue.list", saved)).resolves.toEqual({ ok: true, result: [] });
    await expect(call("li", "catalogue.save", { id, saved: true })).resolves.toMatchObject({
      ok: true,
      result: { saved: true },
    });
    await expect(
      call("li", "catalogue.list", saved, { surface: { name: "chat" } }),
    ).resolves.toMatchObject({ ok: true, result: [{ id, saved: true, author: "Dipper" }] });
    await expect(call("sam", "catalogue.list", saved)).resolves.toEqual({ ok: true, result: [] });
    await expect(call("li", "catalogue.save", { id, saved: false })).resolves.toMatchObject({
      ok: true,
    });
    await expect(call("li", "catalogue.list", saved)).resolves.toEqual({ ok: true, result: [] });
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
    await expect(call("li", "catalogue.list", input)).resolves.toMatchObject({
      ok: true,
      result: [{ id, author: "Workspace" }],
    });
    await expect(call("ana", "catalogue.list", input)).resolves.toEqual({ ok: true, result: [] });
    await expect(call("li", "catalogue.save", { id, saved: true })).resolves.toMatchObject({
      ok: true,
    });
    await setGroup("marketing");
    await expect(call("li", "catalogue.list", { library: "Saved for later" })).resolves.toEqual({
      ok: true,
      result: [],
    });
    const hidden = { ok: false, error: { code: "not_found" } };
    await expect(call("li", "catalogue.get", { id })).resolves.toMatchObject(hidden);
    await expect(call("li", "catalogue.save", { id, saved: true })).resolves.toMatchObject(hidden);
    await expect(call("ana", "catalogue.get", { id })).resolves.toMatchObject({
      ok: true,
      result: { method: "Check the estimate.", saved: false },
    });
  });
  it("keeps identity when an app title changes, and exposes no restricted item to other readers", async () => {
    const { call } = await libraryFixture();
    const id = "app:sales";
    await expect(
      call("li", "catalogue.list", { library: "Mine", text: "weekly sales" }),
    ).resolves.toMatchObject({ ok: true, result: [{ id }] });
    await expect(call("sam", "catalogue.get", { id })).resolves.toMatchObject({
      ok: true,
      result: { id },
    });
    await expect(call("ana", "catalogue.get", { id })).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    await expect(
      call("li", "app.set", { app: "sales", title: "New title" }),
    ).resolves.toMatchObject({ ok: true });
    await expect(call("li", "catalogue.get", { id })).resolves.toMatchObject({
      ok: true,
      result: { id, title: "New title" },
    });
  });
});
