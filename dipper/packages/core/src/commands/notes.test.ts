import { expect, it } from "bun:test";
import { fakeCube } from "../test/fake-cube.ts";
import { fail } from "../test/databases.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { resetCube } from "../test/metric-repo.ts";
import { noteCases, noteRepo, SAM, workspaceOf } from "../test/note-cases.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";

const fake = fakeCube(resetCube);

noteCases(fake, async () =>
  Promise.resolve({ ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() }),
);

it("keeps nothing in memory for a workspace without sign-in, and says what it needs", async () => {
  const stores = memoryStores(fail, { testAudit: true });
  expect(stores.notes).toBeUndefined();
  const repoDir = await noteRepo();
  const config = { webUrl: "http://127.0.0.1:4173" };
  for (const each of [
    workspaceOf(repoDir, fake, { stores, config, signIn: false }),
    workspaceOf(repoDir, fake, {
      stores: { ...stores, notes: memoryNotes() },
      config,
      signIn: false,
    }),
    workspaceOf(repoDir, fake, {}),
  ]) {
    for (const surface of [
      { name: "web", via: "picker" },
      { name: "cli", via: "process", scope: "write" },
    ] as const) {
      const context = await each.as(SAM, { surface });
      for (const [name, input] of [
        ["note.create", { text: "Lost?" }],
        ["note.list", {}],
      ] as const) {
        const reply = await runCommand(name, input, context);
        expect(reply).toMatchObject({ ok: false });
        expect(JSON.stringify(reply)).toMatch(/not_set_up|forbidden/u);
      }
    }
  }
  const context = await workspaceOf(repoDir, fake, { stores, config, signIn: false }).as(SAM);
  const reply = await runCommand("note.list", {}, context);
  expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(JSON.stringify(reply)).toContain("sign-in");
});
