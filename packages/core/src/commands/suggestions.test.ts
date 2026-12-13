import Type from "typebox";
import { expect, it } from "bun:test";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { answer } from "../test/result.ts";
import { NoteDetail, NoteInput } from "../notes/schema.ts";
import { Sources } from "../notes/evidence-schema.ts";

const Pending = Type.Object({
  id: Type.String(),
  proposed: NoteInput,
  audience: Type.String(),
  homeTitle: Type.String(),
});
const evidence = {
  source: "Friday refunds investigation",
  reason: "The timing changed our result.",
};
const preference: NoteInput = {
  ...decision("personal", "Time zone"),
  type: "Preference",
  body: "Always show UTC.",
};
it("stages even an explicit preference, lets only its author decide, and uses only edited, approved wording", async () => {
  const { call } = await libraryFixture();
  const stage = async () =>
    answer(Pending, await call("li", "suggestion.propose", { proposed: preference, ...evidence }));
  const evidenceForMe = async () =>
    answer(Sources, await call("li", "note.resolve", { text: "Today" }));
  const first = await stage();
  expect(first).toMatchObject({ ...evidence, homeTitle: "Personal", audience: "Only you" });
  expect(await evidenceForMe()).toEqual([]);
  expect(await call("omar", "suggestion.list")).toMatchObject({ result: [] });
  const approve = { id: first.id, wording: preference, audience: first.audience };
  expect(await call("omar", "suggestion.approve", approve)).toMatchObject({ ok: false });
  expect(await call("li", "suggestion.dismiss", { id: first.id })).toMatchObject({ ok: true });
  expect(await call("li", "suggestion.approve", approve)).toMatchObject({ ok: false });
  expect(await evidenceForMe()).toEqual([]);
  const second = await stage();
  const edited = {
    ...approve,
    id: second.id,
    wording: { ...preference, body: "Show local time first." },
  };
  expect(await call("li", "suggestion.approve", edited)).toMatchObject({
    result: { status: "Unverified", checks: [] },
  });
  expect(await call("li", "suggestion.approve", edited)).toMatchObject({ ok: false });
  expect(await call("li", "suggestion.list")).toMatchObject({ result: [] });
  expect(await evidenceForMe()).toMatchObject([
    { body: edited.wording.body, status: "Unverified" },
  ]);
  expect(await call("sam", "note.list")).toMatchObject({ result: { notes: [] } });
});
it("compares the current wording with a proposed observation, refusing an unreviewed audience or revision", async () => {
  const { call } = await libraryFixture();
  const original = answer(NoteDetail, await call("li", "note.save", decision()));
  const target = { id: original.id, version: 1 };
  const proposed: NoteInput = {
    ...decision(),
    type: "Observation",
    body: "Refunds can settle late on Fridays.",
  };
  const input = { ...evidence, proposed, target };
  expect(await call("sam", "suggestion.propose", input)).toMatchObject({ ok: false });
  const pending = answer(Pending, await call("li", "suggestion.propose", input));
  expect(pending).toMatchObject({ current: { body: original.body }, proposed, ...evidence });
  const approve = { id: pending.id, wording: proposed, audience: pending.audience };
  expect(
    await call("li", "suggestion.approve", { ...approve, audience: "Only you" }),
  ).toMatchObject({ ok: false });
  expect(await call("li", "suggestion.approve", { ...approve, wording: preference })).toMatchObject(
    { ok: false },
  );
  await call("li", "note.save", { ...decision(), ...target, body: "Use the ledger date." });
  expect(await call("li", "suggestion.approve", approve)).toMatchObject({
    error: { code: "conflict" },
  });
  expect(await call("li", "suggestion.get", { id: pending.id })).toMatchObject({
    result: { conflict: true },
  });
  const fresh = answer(
    Pending,
    await call("li", "suggestion.propose", { ...input, target: { ...target, version: 2 } }),
  );
  expect(await call("li", "suggestion.approve", { ...approve, id: fresh.id })).toMatchObject({
    result: { status: "Unverified", revision: 3 },
  });
  expect(await call("sam", "note.get", { id: target.id })).toMatchObject({
    result: { body: proposed.body },
  });
  await call("li", "note.remove", { id: target.id, version: 3 });
  expect(await call("li", "suggestion.list")).toMatchObject({ result: [] });
});
it("rechecks edit authority against the live home and never suggests a shared preference or a move from private", async () => {
  const { call, as } = await libraryFixture();
  const stage = async (proposed: NoteInput) =>
    call("li", "suggestion.propose", { ...evidence, proposed });
  expect(await stage({ ...preference, home: "app:sales" })).toMatchObject({ ok: false });
  const original = answer(NoteDetail, await call("li", "note.save", decision("personal")));
  const target = { id: original.id, version: original.version };
  expect(
    await call("li", "suggestion.propose", { ...evidence, proposed: decision(), target }),
  ).toMatchObject({ ok: false });
  const staged = answer(Pending, await stage(decision()));
  const demoted = { person: { ...as("li").person, role: "viewer" as const } };
  expect(await call("li", "suggestion.list", {}, demoted)).toMatchObject({ result: [] });
  expect(
    await call(
      "li",
      "suggestion.approve",
      { id: staged.id, wording: decision(), audience: staged.audience },
      demoted,
    ),
  ).toMatchObject({ ok: false });
});
