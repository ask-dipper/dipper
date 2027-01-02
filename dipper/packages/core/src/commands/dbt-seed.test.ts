// How much CSV dbt.draft takes as text: a file's worth where no AI model writes it, and a
// paste's worth where one does.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import type { SeedDraftBody } from "../dbt/seed.ts";
import type { DbtChecks } from "../loads/dbt-checks.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { clientRepo } from "../test/client-repo.ts";
import { matching } from "../test/matching.ts";

const fake = salesCube();
let context: Context;

const PROJECT = 'name: probe\nversion: "1.0.0"\nconfig-version: 2\nprofile: probe\n';
const long = `region,target\n${Array.from({ length: 4000 }, (_, i) => `r${String(i)},100`).join("\n")}\n`;

const draftFrom = async (surface: Surface, csv = long) =>
  runCommand(
    "dbt.draft",
    {
      kind: "dbt.seed",
      name: "targets",
      description: "One region's target.",
      csv,
      columns: [
        { name: "region", type: "varchar", description: "The region.", pii: false },
        { name: "target", type: "integer", description: "Its target.", pii: false },
      ],
    },
    { ...context, surface },
  );

describe("a seed's CSV as text", () => {
  beforeEach(async () => {
    const repoDir = await clientRepo(true);
    await mkdir(join(repoDir, "transform"), { recursive: true });
    await writeFile(join(repoDir, "transform", "dbt_project.yml"), PROJECT);
    context = {
      ...fake.as("omar@acme.com", repoDir),
      draftStores: { "dbt.seed": memoryDrafts<SeedDraftBody>() },
    };
  });

  it("takes a file's worth from the CLI, and later reads it without its every row", async () => {
    expect(long.length).toBeGreaterThan(20_000);
    expect(await draftFrom({ name: "cli", via: "operator", scope: "write" })).toMatchObject({
      ok: true,
      result: { version: 1, table: { rows: 4000, columns: 2 } },
    });
    const kept = await runCommand("draft.get", { kind: "dbt.seed", name: "targets" }, context);
    expect(kept).toMatchObject({ ok: true, result: { table: { rows: 4000 } } });
    expect(JSON.stringify(kept)).not.toContain("r3999");
  });

  it("counts a file's size in bytes, as an attached file's is", async () => {
    const wide = `region,target\n${"é".repeat(1_500_000)},100\n`;
    expect(await draftFrom({ name: "cli", via: "operator", scope: "write" }, wide)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/2,000,000 bytes/u) },
    });
  });

  it("keeps the small cap where an AI model writes the call", async () => {
    expect(await draftFrom({ name: "chat" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: matching(/over 20,000/u) },
    });
  });
});

it("keeps the draft when the caller stops waiting for the rules check", async () => {
  const repoDir = await clientRepo(true);
  await mkdir(join(repoDir, "transform"), { recursive: true });
  await writeFile(join(repoDir, "transform", "dbt_project.yml"), PROJECT);
  await writeFile(join(repoDir, "client.yaml"), "client: acme\n");
  const run = { id: "rules-1", load: "dbt_rules", status: "queued" as const };
  const gone = new AbortController();
  const checks: DbtChecks = {
    start: async () => Promise.resolve(run),
    latest: async () => Promise.resolve(undefined),
    keep: async () => Promise.resolve(run),
    rules: {
      start: async () => {
        gone.abort();
        return Promise.reject(new Error("The caller hung up."));
      },
      latest: async () => Promise.resolve(undefined),
    },
  };
  const later = {
    ...fake.as("omar@acme.com", repoDir),
    draftStores: { "dbt.seed": memoryDrafts<SeedDraftBody>() },
  };
  context = { ...later, dbtChecks: checks, signal: gone.signal };
  await draftFrom({ name: "chat" }, "region,target\nwest,100\n").catch(() => undefined);
  const kept = await runCommand("draft.get", { kind: "dbt.seed", name: "targets" }, later);
  expect(kept).toMatchObject({ ok: true, result: { version: 1 } });
  expect(gone.signal.aborted).toBe(true);
});
