import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { Checklist } from "../discover/collection-schema.ts";
import { WorkingKey } from "../notes/working-schema.ts";
import { SALES, NOW } from "./client-repo.ts";

const chat = {
  surface: { name: "chat" },
  origin: { conversation: "refunds" },
  conversations: async () => Promise.resolve([{ id: "refunds", createdAt: NOW }]),
} as const;
async function setup() {
  const { call, repoDir } = await libraryFixture(true);
  async function replace() {
    expect(await call("li", "app.remove", { app: "sales", confirm: true })).toMatchObject({
      ok: true,
    });
    const folder = join(repoDir, "apps", "sales");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "app.yaml"), SALES.replace("Weekly sales", "Replacement"));
  }
  return { call, replace };
}
it("never revives a working note against replacement evidence with the same app and component IDs", async () => {
  const { call, replace } = await setup();
  const working = answer(
    WorkingKey,
    await call(
      "sam",
      "working.save",
      { topic: "Refunds", next: "Reconcile totals", evidence: ["component:sales:orders"] },
      chat,
    ),
  );
  await replace();
  expect(await call("sam", "working.resume", working, chat)).toMatchObject({ ok: false });
});
it("requires a human to choose and check a new app even if it reuses a deleted app's ID", async () => {
  const { call, replace } = await setup();
  const step = "template:cover";
  const { id, version } = answer(
    Checklist,
    await call("sam", "collection.start", { id: "collection:stock" }),
  );
  const list = answer(
    Checklist,
    await call("sam", "collection.change", { id, version, step, action: "Reuse", app: "sales" }),
  );
  const checked = answer(
    Checklist,
    await call("sam", "collection.verify", {
      id,
      version: list.version,
      step,
      evidence: "Reconciled receipts.",
    }),
  );
  expect(checked.verified).toBe(1);
  await replace();
  const reopened = answer(Checklist, await call("sam", "collection.get", { id }));
  expect(reopened.verified).toBe(0);
  expect(reopened.version).toBeGreaterThan(checked.version);
  expect(reopened.markdown).not.toContain("Replacement");
  expect(reopened.markdown).not.toContain("Reconciled receipts.");
});
it("drops old bookmarks when an app is deleted", async () => {
  const { call, replace } = await setup();
  const id = "app:sales";
  expect(await call("sam", "catalogue.save", { id, saved: true })).toMatchObject({
    result: { saved: true },
  });
  await replace();
  expect(await call("sam", "catalogue.get", { id })).toMatchObject({
    result: { title: "Replacement", saved: false },
  });
});
