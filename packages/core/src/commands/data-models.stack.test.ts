// Verify the model in Discover against the definitions Cube exposes to each signed-in person.
import { appendFile, cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { ModelView } from "../discover/model-schema.ts";
import { answer } from "../test/result.ts";
import { runCommand } from "../registry.ts";
import { policyNamesOf } from "../access/access.ts";
import { loadMeta } from "../cube/client.ts";

it("shows Acme’s installed preset, the caller’s actual measures and a custom change for review", async () => {
  const cfg = readTestStack();
  const root = await mkdtemp(join(tmpdir(), "dipper-stack-model-"));
  try {
    const repoDir = join(root, "repo");
    await cp(cfg.repoDir, repoDir, { recursive: true, filter: (path) => !path.endsWith("/.git") });
    const as = async (email: string) =>
      contextFor({ ...cfg, repoDir }, email, { name: "web", via: "session" });
    const input = { id: "model:shopify-sales" };
    const [developer, viewer] = await Promise.all([as("dev@acme.com"), as("sam@acme.com")]);
    const people = [developer, viewer];
    for (const ctx of people) {
      const listing = answer(ModelView, await runCommand("catalogue.model", input, ctx));
      expect(listing.status).toBe("Installed");
      const { cubes } = await loadMeta(ctx.cube, policyNamesOf(ctx.person), ctx.signal);
      const names = new Set(listing.metrics.map((m) => m.name));
      const actual = cubes.flatMap((c) =>
        c.measures.filter((m) => names.has(m.name)).map((m) => m.name),
      );
      expect(actual).toContain("sales.net_revenue");
      expect(listing.current.map((m) => m.name)).toEqual(actual);
    }
    const path = "transform/models/marts/shopify_sales/fct_sales.sql";
    await appendFile(join(repoDir, path), "\n-- team's customisation\n");
    const updated = answer(ModelView, await runCommand("catalogue.model", input, developer));
    expect(updated.status).toBe("Update available");
    expect(updated.changes).toEqual([{ path, change: "Different" }]);
    expect(updated.skill).toBe("shopify-sales");
    const seen = answer(ModelView, await runCommand("catalogue.model", input, viewer));
    expect(seen.status).toBe("Update available");
    expect(seen.changes).toEqual([]);
    expect(seen.skill).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
