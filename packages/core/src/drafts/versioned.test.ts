// Versioned drafts: clearPublished runs directly when handed a held lock token, and acquires the
// repo write lock when omitted.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { contextIn } from "../commands/client-repo.ts";
import { withWriteLock } from "../repo/lock.ts";
import { memoryDrafts } from "./store.ts";
import { clearPublished, saveDraft, type Drafts } from "./versioned.ts";

interface Demo {
  readonly name: string;
}

describe("clearPublished", () => {
  const makeFixture = async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-versioned-"));
    const store = memoryDrafts<{ name: string; definition: Demo; by: string; at: string }>();
    const drafts: Drafts<Demo> = {
      noun: "metric",
      openStore: () => undefined,
      nameOf: (definition) => definition.name,
      store: () => store,
    };
    const cube = { apiUrl: "http://127.0.0.1:0", secret: "test" };
    const context: Context = contextIn(repoDir, "sam@acme.com", cube);
    return { repoDir, store, drafts, context };
  };

  it("clears directly inside an active write lock when given the held token", async () => {
    const { repoDir, store, drafts, context } = await makeFixture();
    const version = await saveDraft(drafts, context, {
      definition: { name: "orders.margin" },
      expected: 0,
    });
    const cleared = await withWriteLock(repoDir, async (held) =>
      clearPublished(drafts, context, { name: "orders.margin", version }, held),
    );
    expect(cleared).toBe(true);
    expect(await store.get("orders.margin")).toEqual({ version: 2, draft: undefined });
  });

  it("waits for the repo write lock when called without a held token", async () => {
    const { repoDir, store, drafts, context } = await makeFixture();
    const version = await saveDraft(drafts, context, {
      definition: { name: "orders.margin" },
      expected: 0,
    });
    let clearing: Promise<boolean> | undefined;
    await withWriteLock(repoDir, async () => {
      clearing = clearPublished(drafts, context, { name: "orders.margin", version });
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(await store.get("orders.margin")).toHaveProperty("draft.name", "orders.margin");
    });
    expect(await clearing).toBe(true);
    expect(await store.get("orders.margin")).toEqual({ version: 2, draft: undefined });
  });
});
