// Focused tests for the App Draft module seam: rewriteAppDrafts under the repo write lock.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contextIn } from "../../commands/client-repo.ts";
import { createAppDraft, memoryAppDrafts, rewriteAppDrafts } from "./draft.ts";

describe("rewriteAppDrafts", () => {
  it("rewrites matching drafts, skips unchanged ones, and ignores invalid rewrites", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-app-drafts-"));
    const drafts = memoryAppDrafts();
    const cube = { apiUrl: "http://127.0.0.1:0", secret: "test" };
    const context = { ...contextIn(repoDir, "li@acme.com", cube), drafts };
    await createAppDraft(context, "sales", "id: sales\ntitle: Sales\nmetric: orders.rev\n");
    await createAppDraft(context, "ops", "id: ops\ntitle: Ops\nmetric: orders.count\n");

    const changed = await rewriteAppDrafts(context, (draft) => ({
      ...draft,
      base: {
        ...draft.base,
        text: draft.base.text.replaceAll("orders.rev", "orders.net_rev"),
      },
    }));
    expect(changed).toEqual(["sales"]);
    await expect(drafts.get("sales")).resolves.toMatchObject({
      version: 2,
      draft: { base: { text: "id: sales\ntitle: Sales\nmetric: orders.net_rev\n" } },
    });
    await expect(drafts.get("ops")).resolves.toMatchObject({ version: 1 });

    // An invalid rewrite (wrong schema shape) is ignored without corrupting the stored draft.
    const invalid = await rewriteAppDrafts(context, () => ({ broken: true }));
    expect(invalid).toEqual([]);
    await expect(drafts.get("sales")).resolves.toMatchObject({ version: 2 });
  });
});
