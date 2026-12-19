import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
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
