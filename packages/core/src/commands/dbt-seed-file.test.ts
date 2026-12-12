// dbt.seed.draft with a CSV file attached in the chat (concept/data-stack.md#seeds): it reads the
// file by its ID, only for the person who attached it, in that conversation, and what it returns
// never holds the file's every row.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { folderFiles, type AttachedFiles } from "../chat/attached-files.ts";
import type { Context } from "../command.ts";
import type { DbtChecks } from "../dbt/checks.ts";
import type { SeedDraftBody } from "../dbt/seed.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { contextIn, supportContext } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com";
const NAME = "store_regions";

/** Made-up rows, more than a person may paste into the chat. */
const BIG = `store,region\n${Array.from({ length: 3000 }, (_row, at) => `s${String(at)},north\n`).join("")}`;

const COLUMNS = [
  { name: "store", type: "varchar", description: "The store.", pii: false },
  { name: "region", type: "varchar", description: "Its region.", pii: false },
];

const DRAFT = { seed: NAME, description: "One store's region.", columns: COLUMNS };

let repoDir: string;
let seeds: ReturnType<typeof memoryDrafts<SeedDraftBody>>;
let files: AttachedFiles;

beforeEach(async () => {
  repoDir = await repoWithMarts();
  seeds = memoryDrafts<SeedDraftBody>();
  files = folderFiles(join(await mkdtemp(join(tmpdir(), "dipper-files-")), "attached"));
});

/** Where Pipelines' Dagster is set up but has checked nothing yet. */
const checks: DbtChecks = {
  start: vi.fn<DbtChecks["start"]>(),
  latest: vi.fn<DbtChecks["latest"]>().mockResolvedValue(undefined),
  rules: { start: vi.fn<DbtChecks["start"]>(), latest: vi.fn<DbtChecks["latest"]>() },
};

const as = (email: string, conversation?: string): Context => ({
  ...(email === OMAR ? contextIn(repoDir, email, CUBE) : supportContext(repoDir, CUBE)),
  draftStores: { "dbt.seed": seeds },
  dbtChecks: checks,
  attachedFiles: files,
  ...(conversation === undefined ? {} : { origin: { conversation } }),
});

const attach = async (text: string = BIG): Promise<string> =>
  files.keep({ conversation: "c-1", person: OMAR, name: "stores.csv", text });

const draft = async (input: object, context: Context = as(OMAR, "c-1")) =>
  runCommand("dbt.seed.draft", input, context);

const messageOf = (outcome: Awaited<ReturnType<typeof draft>>): string =>
  outcome.ok ? "" : outcome.error.message;

describe("dbt.seed.draft with an attached file", () => {
  it("keeps a file larger than pasted text may be, and sums it up", async () => {
    expect(BIG.length).toBeGreaterThan(20_000);
    const file = await attach();
    const outcome = await draft({ ...DRAFT, file });
    expect(outcome).toMatchObject({
      ok: true,
      result: { seed: NAME, table: { rows: 3000, columns: 2 }, version: 1 },
    });
    expect(JSON.stringify(outcome)).not.toContain("s2999");
    expect((await seeds.get(NAME)).draft?.definition).toEqual({ ...DRAFT, csv: BIG, file });
  });

  it("reads nothing for another person, another conversation, or a call from outside the chat", async () => {
    const file = await attach();
    for (const context of [as("support", "c-1"), as(OMAR, "c-2"), as(OMAR)]) {
      const outcome = await draft({ ...DRAFT, file }, context);
      expect(outcome).toMatchObject({ ok: false, error: { code: "not_found" } });
    }
    expect((await seeds.get(NAME)).draft).toBeUndefined();
  });

  it("takes the table one way only", async () => {
    const file = await attach();
    const both = await draft({ ...DRAFT, file, csv: "store,region\na,b\n" });
    expect(both).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(both)).toContain("one way");
    expect(messageOf(await draft(DRAFT))).toContain("one way");
  });

  it("refuses a file over the cap", async () => {
    const row = `s,${"x".repeat(98)}\n`;
    const file = await attach(`store,region\n${row.repeat(20_001)}`);
    expect(messageOf(await draft({ ...DRAFT, file }))).toContain("over 2,000,000 characters");
  });

  it("shows a file's table without its every row in draft.get and draft.discard", async () => {
    const file = await attach();
    await draft({ ...DRAFT, file });
    const got = await runCommand("draft.get", { kind: "dbt.seed", name: NAME }, as(OMAR));
    expect(got).toMatchObject({
      ok: true,
      result: {
        definition: { ...DRAFT, file },
        table: { header: ["store", "region"], rows: 3000 },
      },
    });
    expect(JSON.stringify(got)).not.toContain("s2999");
    const preview = await runCommand("draft.preview", { kind: "dbt.seed", name: NAME }, as(OMAR));
    expect(preview).toMatchObject({ ok: true, result: { table: { after: { rows: 3000 } } } });
    expect(JSON.stringify(preview)).not.toContain("s2999");
    const dropped = await runCommand(
      "draft.discard",
      { kind: "dbt.seed", name: NAME, version: 1 },
      as(OMAR),
    );
    expect(dropped).toMatchObject({ ok: true, result: { table: { rows: 3000 } } });
    expect(JSON.stringify(dropped)).not.toContain("s2999");
  });
});
