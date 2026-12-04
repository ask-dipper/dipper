// The draft stores: in memory, and in a folder that the CLI and the web server share.
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileDrafts } from "./file.ts";
import type { DraftBody } from "./schema.ts";
import { memoryDrafts, storeOf } from "./store.ts";

function body(changes: number): DraftBody {
  return {
    app: "sales",
    base: { text: "id: sales\n", hash: "abc" },
    entries: Array.from({ length: changes }, (_, i) => ({
      kind: "op" as const,
      id: `c${String(i)}`,
      by: "li@acme.com",
      at: "2026-11-18T14:00:00.000Z",
      op: { op: "component.remove" as const, id: `x${String(i)}` },
    })),
    createdAt: "2026-11-18T14:00:00.000Z",
    createdBy: "li@acme.com",
    updatedAt: "2026-11-18T14:00:00.000Z",
  };
}

const tempDir = async () => mkdtemp(join(tmpdir(), "dipper-drafts-"));

describe.each([
  ["memory", async () => Promise.resolve(memoryDrafts())],
  ["file", async () => fileDrafts(await tempDir())],
])("the %s draft store", (_, open) => {
  it("has no draft at version 0 until one is written", async () => {
    const store = await open();
    await expect(store.get("sales")).resolves.toEqual({ version: 0, draft: undefined });
    await expect(store.list()).resolves.toEqual([]);
  });

  it("writes only over the version the writer read", async () => {
    const store = await open();
    await expect(store.update("sales", 0, body(1))).resolves.toBe(1);
    await expect(store.update("sales", 0, body(2))).resolves.toBeUndefined();
    await expect(store.update("sales", 1, body(2))).resolves.toBe(2);
    await expect(store.get("sales")).resolves.toEqual({ version: 2, draft: body(2) });
    await expect(store.list()).resolves.toEqual([{ ...body(2), version: 2 }]);
  });

  it("keeps counting after a delete, so a version from the old draft never matches", async () => {
    const store = await open();
    await store.update("sales", 0, body(1));
    await expect(store.update("sales", 1, null)).resolves.toBe(2);
    await expect(store.get("sales")).resolves.toEqual({ version: 2, draft: undefined });
    await expect(store.list()).resolves.toEqual([]);
    await expect(store.update("sales", 1, body(1))).resolves.toBeUndefined();
    await expect(store.update("sales", 2, body(1))).resolves.toBe(3);
  });
});

describe("the file draft store", () => {
  it("keeps drafts when it opens again on the same folder", async () => {
    const dir = await tempDir();
    await fileDrafts(dir).update("sales", 0, body(1));
    await expect(fileDrafts(dir).get("sales")).resolves.toEqual({ version: 1, draft: body(1) });
  });

  it("leaves no half-written file behind a change", async () => {
    const dir = await tempDir();
    const store = fileDrafts(dir);
    await store.update("sales", 0, body(1));
    await store.update("sales", 1, null);
    await expect(readdir(dir)).resolves.toEqual(["sales.json"]);
  });

  it("lists the drafts it can read, and reports a file it can't instead of failing", async () => {
    const dir = await tempDir();
    const reported: unknown[] = [];
    const store = fileDrafts(dir, (error) => reported.push(error));
    await store.update("sales", 0, body(1));
    await writeFile(join(dir, "broken.json"), "{ not json");
    await expect(store.list()).resolves.toEqual([{ ...body(1), version: 1 }]);
    expect(reported).toHaveLength(1);
    expect(String(reported[0])).toContain("broken.json");
  });

  it("refuses a file it didn't write", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "sales.json"), JSON.stringify({ version: "one" }));
    await expect(fileDrafts(dir).get("sales")).rejects.toThrow("isn't a draft Dipper wrote");
  });
});

describe("a Dipper with no draft store", () => {
  it("says drafts aren't set up here, as for any other store it doesn't have", () => {
    expect(() => storeOf(undefined)).toThrow(expect.objectContaining({ code: "not_set_up" }));
  });
});
