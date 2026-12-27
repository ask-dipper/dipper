import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { workspaceIdIn } from "../access/access.ts";
import { newSubjectId } from "../repo/subject.ts";
import { CONTEXT_FILE } from "../brand-context.ts";
import { contextFor } from "../context.ts";
import { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { validateRepo } from "../validate-repo.ts";
import { readBriefForModel } from "./brief-read.ts";

const AUTH = { secret: "s".repeat(32), databaseUrl: "postgres://unused" };
const CLI = { name: "cli" as const, via: "process" as const, scope: "write" as const };
const SESSION = { name: "web" as const, via: "session" as const };

const fake = fakeCube();
const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

async function setup() {
  const repoDir = await fixtureRepo();
  await writeFile(
    join(repoDir, CONTEXT_FILE),
    "Acme sells blankets. Contact ceo@acme.com.\n",
    "utf8",
  );
  const stores = {
    ...memoryStores(
      (error) => {
        throw error;
      },
      { testAudit: true },
    ),
    notes: memoryNotes(),
  };
  const as = async (email: string, surface: typeof CLI | typeof SESSION = SESSION) =>
    contextFor({ repoDir, cube: fake.cube, auth: AUTH }, email, surface, { stores });
  const maya = await as("maya@acme.com", CLI);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
  return { repoDir, stores, as, maya };
}

function parseNote(reply: Awaited<ReturnType<typeof runCommand>>): NoteView {
  expect(reply.ok).toBe(true);
  if (!reply.ok || !Value.Check(NoteView, reply.result)) {
    throw new Error("Expected NoteView.");
  }
  return reply.result;
}

describe("company brief from foundational notes", () => {
  it("imports context.md as single authority, masks contacts for models, and exports back", async () => {
    const { repoDir, as, maya } = await setup();
    expect(await runCommand("context.import", {}, maya)).toMatchObject({
      ok: true,
      result: { imported: true, alreadyImported: false, preview: true },
    });
    expect(await runCommand("context.import", { confirm: true }, maya)).toMatchObject({
      ok: true,
      result: { imported: true, alreadyImported: false, fileRemoved: true, preview: false },
    });
    expect(await exists(join(repoDir, CONTEXT_FILE))).toBe(false);
    // context.get, context.assemble, and model prompts read the migrated brief.
    const sam = await as("sam@acme.com");
    expect(await runCommand("context.get", {}, sam)).toMatchObject({
      ok: true,
      result: { text: "Acme sells blankets. Contact ceo@acme.com." },
    });
    expect(await readBriefForModel(sam)).toBe("Acme sells blankets. Contact [email].");
    expect(await readBriefForModel(maya, false)).toBe("Acme sells blankets. Contact [email].");
    const assembled = await runCommand("context.assemble", { brief: true }, sam);
    expect(assembled.ok && JSON.stringify(assembled.result)).toContain('"id":"brief"');
    // Leftover context.md fails validation; context.publish refuses after migration.
    await writeFile(join(repoDir, CONTEXT_FILE), "Other text.\n", "utf8");
    const reports = await validateRepo(maya);
    expect(reports.find((r) => r.file === CONTEXT_FILE)?.problems[0]).toContain("imported");
    expect(await runCommand("context.publish", { text: "Direct write." }, maya)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    // Export restores context.md and file authority.
    expect(await runCommand("context.export", { confirm: true }, maya)).toMatchObject({
      ok: true,
      result: { exported: true },
    });
    expect(await exists(join(repoDir, CONTEXT_FILE))).toBe(true);
  });

  it("handles the two imports independently and rechecks the workspace on each read", async () => {
    const { repoDir, maya } = await setup();
    const before = await readBriefForModel(maya);
    expect(await runCommand("event.import", { confirm: true }, maya)).toMatchObject({ ok: true });
    expect(await readBriefForModel(maya)).toBe(before);
    expect(await runCommand("context.import", { confirm: true }, maya)).toMatchObject({ ok: true });
    const file = join(repoDir, CONTEXT_FILE);
    await writeFile(file, "File copy.\n");
    expect(await readBriefForModel(maya)).toBe(before?.trim());
    const path = join(repoDir, "access.yaml");
    const original = await readFile(path, "utf8");
    const workspace = workspaceIdIn(original);
    if (workspace === undefined) {
      throw new Error("Expected an initialized workspace.");
    }
    await writeFile(path, original.replace(workspace, newSubjectId()));
    expect(await readBriefForModel(maya)).toBe("File copy.\n");
    await writeFile(path, original);
    expect(await readBriefForModel(maya)).toBe(before?.trim());
  });

  it("keeps an empty brief in notes until it is exported", async () => {
    const { repoDir, maya } = await setup();
    const imported = await runCommand("context.import", { confirm: true }, maya);
    if (!imported.ok || !Value.Check(Type.Object({ noteId: Type.String() }), imported.result)) {
      throw new Error("Expected an imported note.");
    }
    expect(await runCommand("brief.remove", { id: imported.result.noteId }, maya)).toMatchObject({
      ok: true,
      result: { removed: true },
    });
    expect(await runCommand("context.get", {}, maya)).toMatchObject({
      ok: true,
      result: { text: null, warnings: [] },
    });
    expect(await readBriefForModel(maya)).toBeUndefined();
    const assembled = await runCommand("context.assemble", { brief: true }, maya);
    expect(assembled.ok).toBe(true);
    expect(JSON.stringify(assembled)).not.toContain('"kind":"brief"');
    const write = async () => runCommand("context.publish", { text: "File text." }, maya);
    expect(await write()).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await exists(join(repoDir, CONTEXT_FILE))).toBe(false);
    expect(await runCommand("brief.list", {}, maya)).toMatchObject({
      ok: true,
      result: { migrated: true, entries: [] },
    });
    expect(await runCommand("context.export", { confirm: true }, maya)).toMatchObject({
      ok: true,
      result: { exported: false },
    });
    expect(await write()).toMatchObject({ ok: true });
    expect(await readBriefForModel(maya)).toBe("File text.\n");
  });

  it("lets admins or developers pin exact revisions without a second approval while editor proposals leave the live brief unchanged", async () => {
    const { as, maya } = await setup();
    expect(await runCommand("context.import", { confirm: true }, maya)).toMatchObject({ ok: true });
    const priya = await as("priya@acme.com"); // editor
    const dev = await as("dev@acme.com"); // developer
    // Editor publishes an ordinary workspace note: live brief does NOT change, and editor can't call brief.add.
    const proposal = parseNote(
      await runCommand("note.create", { text: "We call online sales DTC." }, priya),
    );
    await runCommand("note.publish", { id: proposal.id, revision: proposal.revision }, priya);
    expect(
      await runCommand("brief.add", { id: proposal.id, revision: proposal.revision }, priya),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await runCommand("context.get", {}, priya)).toMatchObject({
      ok: true,
      result: { text: "Acme sells blankets. Contact ceo@acme.com." },
    });
    // Developer pins the exact revision directly, and can also pin their own published note without a second approval.
    expect(
      await runCommand("brief.add", { id: proposal.id, revision: proposal.revision }, dev),
    ).toMatchObject({ ok: true, result: { entries: 2 } });
    const own = parseNote(
      await runCommand("note.create", { text: "Fiscal year starts Feb 1." }, dev),
    );
    await runCommand("note.publish", { id: own.id, revision: own.revision }, dev);
    expect(
      await runCommand("brief.add", { id: own.id, revision: own.revision }, dev),
    ).toMatchObject({
      ok: true,
      result: { entries: 3 },
    });
    // Revising and publishing a new version of the proposal does NOT change the pinned brief revision.
    const v2 = parseNote(
      await runCommand(
        "note.revise",
        { id: proposal.id, revision: proposal.revision, text: "Unapproved new wording." },
        priya,
      ),
    );
    await runCommand("note.publish", { id: proposal.id, revision: v2.revision }, priya);
    const live = await runCommand("context.get", {}, priya);
    expect(live.ok && JSON.stringify(live.result)).toContain("We call online sales DTC.");
    expect(live.ok && JSON.stringify(live.result)).not.toContain("Unapproved new wording.");
    // Withdrawing a brief note removes it from the live brief.
    await runCommand("note.withdraw", { id: own.id, revision: own.revision }, dev);
    const afterWithdraw = await runCommand("context.get", {}, priya);
    expect(afterWithdraw.ok && JSON.stringify(afterWithdraw.result)).not.toContain("Fiscal year");
  });
});
