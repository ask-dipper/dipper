import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { NoteDetail } from "../notes/schema.ts";
import { Catalogue } from "../discover/schema.ts";
import { onlyMe, type Versioned } from "../discover/share-schema.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { skillsFor } from "../skills/repo.ts";
import { switchedOff } from "../skills/switch.ts";

const view = Type.Object({
  id: Type.String(),
  name: Type.String(),
  title: Type.String(),
  version: Type.Integer(),
  kind: Type.String(),
  instructions: Type.String(),
  enabled: Type.Boolean(),
  canEdit: Type.Boolean(),
  canRun: Type.Boolean(),
  canReview: Type.Boolean(),
  pending: Type.Boolean(),
});
const draft = {
  title: "End of week",
  description: "Summarize sales on Friday.",
  instructions: "Read the last week of orders.",
  intendedAudience: "Marketing",
};
const key = ({ id, version }: Versioned) => ({ id, version });
const recipients = { ...onlyMe(), groups: ["marketing"] };
const db = salesCube();

it("keeps methods private, serves a reviewed live edit and leaves a recipient's copy independent", async () => {
  const { call, as } = await libraryFixture();
  const first = answer(view, await call("sam", "skill.create", draft));
  const id = first.id;
  const run = { name: first.name };
  const note = answer(NoteDetail, await call("sam", "note.save", decision(id)));
  expect(
    await call("omar", "skill.publish", {
      skill: first.name,
      text: `---\nname: ${first.name}\ndescription: A brand method\n---\nLook up revenue.\n`,
    }),
  ).toMatchObject({ ok: false });
  for (const other of ["ana", "maya", "omar"]) {
    expect(await call(other, "skill.inspect", { id })).toMatchObject({ ok: false });
    expect(await call(other, "skill.get", run)).toMatchObject({ ok: false });
  }
  expect(
    await call("sam", "skill.share", { ...key(first), audience: { ...onlyMe(), workspace: true } }),
  ).toMatchObject({ ok: false });
  const shared = answer(
    view,
    await call("sam", "skill.share", { ...key(first), audience: recipients }),
  );
  expect(await call("ana", "note.get", { id: note.id })).toMatchObject({ ok: true });
  expect((await skillsFor(as("ana"))).some((s) => s.name === first.name)).toBe(true);
  const copy = answer(view, await call("ana", "skill.copy", { ...key(shared), title: "My check" }));
  expect(copy.id).not.toBe(id);
  expect(await call("sam", "skill.get", { name: copy.name })).toMatchObject({ ok: false });
  expect(await call("ana", "note.references", { id: copy.id })).toMatchObject({
    ok: true,
    result: { owned: [], links: [] },
  });
  const edit = {
    ...key(shared),
    title: "Renamed method",
    description: draft.description,
    instructions: "Compare two weeks.",
  };
  expect(await call("sam", "skill.edit", edit)).toMatchObject({ ok: false });
  const approved = { ...edit, confirm: true };
  expect(await call("ana", "skill.edit", approved)).toMatchObject({ ok: false });
  const live = answer(view, await call("sam", "skill.edit", approved));
  expect(live.name).toEqual(first.name);
  expect(await call("sam", "skill.edit", approved)).toMatchObject({ ok: false });
  expect(await call("ana", "skill.get", run)).toMatchObject({
    ok: true,
    result: { instructions: edit.instructions },
  });
  expect(await call("ana", "skill.switch", { ...key(live), enabled: false })).toMatchObject({
    ok: false,
  });
  const disabled = answer(
    view,
    await call("sam", "skill.switch", { ...key(live), enabled: false }),
  );
  expect(await call("ana", "skill.get", run)).toMatchObject({ ok: false });
  expect((await skillsFor(as("ana"))).some((s) => s.name === first.name)).toBe(false);
  const on = answer(view, await call("sam", "skill.switch", { ...key(disabled), enabled: true }));
  const revoked = answer(
    view,
    await call("sam", "skill.share", { ...key(on), audience: onlyMe() }),
  );
  expect(await call("ana", "note.get", { id: note.id })).toMatchObject({ ok: false });
  expect(await call("ana", "skill.get", run)).toMatchObject({ ok: false });
  expect(await call("sam", "skill.delete", key(revoked))).toMatchObject({ ok: true });
  expect(await call("sam", "note.get", { id: note.id })).toMatchObject({ ok: false });
  expect(await call("ana", "skill.get", { name: copy.name })).toMatchObject({
    ok: true,
    result: { instructions: draft.instructions },
  });
});

it("only exposes a submitted method for review and promotes the reviewed revision through the workspace repo", async () => {
  const { call, repoDir } = await libraryFixture(true);
  const first = answer(view, await call("sam", "skill.create", draft));
  const id = first.id;
  const queue = async (who: string) =>
    answer(
      Catalogue,
      await call(
        who,
        "catalogue.list",
        { category: "Skills", library: "For review" },
        { cube: db.cube },
      ),
    );
  const note = answer(NoteDetail, await call("sam", "note.save", decision(id)));
  const submit = async (current: Versioned) =>
    answer(view, await call("sam", "skill.request", key(current)));
  const pending = await submit(first);
  expect(await queue("li")).toHaveLength(0);
  expect((await queue("maya")).map((x) => x.id)).toEqual([id]);
  expect(await call("omar", "skill.inspect", { id })).toMatchObject({
    ok: true,
    result: { canReview: true, canRun: false, canEdit: false },
  });
  expect(await call("omar", "note.get", { id: note.id })).toMatchObject({ ok: false });
  expect(await call("omar", "skill.get", { name: first.name })).toMatchObject({ ok: false });
  const withdraw = answer(view, await call("sam", "skill.withdraw", key(pending)));
  expect(await queue("omar")).toHaveLength(0);
  const again = await submit(withdraw);
  const review = (current: Versioned) => ({ ...key(current), decision: "Approve" });
  expect(await call("maya", "skill.review", review(pending))).toMatchObject({ ok: false });
  expect(await call("li", "skill.review", review(again))).toMatchObject({ ok: false });
  expect(await call("omar", "skill.review", { ...key(again), decision: "Decline" })).toMatchObject({
    ok: true,
  });
  const final = await submit(answer(view, await call("sam", "skill.inspect", { id })));
  expect(await call("maya", "skill.review", review(final))).toMatchObject({ ok: true });
  expect(await queue("maya")).toHaveLength(0);
  const live = answer(view, await call("omar", "skill.inspect", { id }));
  expect(live).toMatchObject({ kind: "client", pending: false, canEdit: true, enabled: true });
  expect(await readFile(join(repoDir, "skills", first.name, "SKILL.md"), "utf8")).toContain(
    draft.instructions,
  );
  expect(await call("li", "note.get", { id: note.id })).toMatchObject({ ok: true });
  expect(await call("sam", "skill.switch", { ...key(live), enabled: false })).toMatchObject({
    ok: false,
  });
  const off = answer(view, await call("omar", "skill.switch", { ...key(live), enabled: false }));
  expect(await call("li", "skill.get", { name: first.name })).toMatchObject({ ok: false });
  const back = answer(view, await call("maya", "skill.switch", { ...key(off), enabled: true }));
  expect(
    await call("omar", "skill.edit", {
      ...key(back),
      title: "Shared review",
      description: draft.description,
      instructions: "Check six weeks.",
      confirm: true,
    }),
  ).toMatchObject({ ok: true });
  expect(await call("li", "skill.get", { name: first.name })).toMatchObject({
    ok: true,
    result: { instructions: "Check six weeks." },
  });
});

it("copies a preset's method without files or rights, and keeps built-in switches in config", async () => {
  const { call, repoDir } = await libraryFixture(true);
  const path = join(repoDir, "dipper.config.yaml");
  await writeFile(path, "# Keep this\nskills: { off: [dipper-101] }\n");
  const id = "skill:why-did-this-change";
  const preset = answer(view, await call("li", "skill.inspect", { id }));
  expect(preset.canEdit).toBe(false);
  const copy = answer(view, await call("li", "skill.copy", { ...key(preset), title: "My change" }));
  expect(copy.instructions).toBe(preset.instructions);
  expect(await call("li", "skill.get", { name: copy.name })).toMatchObject({
    ok: true,
    result: { kind: "personal", inputs: [{ name: "change" }] },
  });
  expect(await call("li", "skill.switch", { ...key(preset), enabled: false })).toMatchObject({
    ok: false,
  });
  const off = answer(view, await call("maya", "skill.switch", { ...key(preset), enabled: false }));
  expect(await switchedOff(repoDir)).toEqual(["dipper-101", preset.name]);
  expect(await call("li", "skill.get", { name: preset.name })).toMatchObject({ ok: false });
  expect(await call("li", "skill.inspect", { id })).toMatchObject({ ok: false });
  expect(await call("li", "skill.get", { name: copy.name })).toMatchObject({ ok: true });
  expect(await call("omar", "skill.switch", { ...key(off), enabled: true })).toMatchObject({
    ok: true,
  });
  expect(await switchedOff(repoDir)).toEqual(["dipper-101"]);
  expect(await readFile(path, "utf8")).toContain("# Keep this");
});
