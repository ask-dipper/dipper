import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { answer } from "../test/result.ts";
import { libraryFixture } from "../test/library.ts";
import { decision } from "../test/context-notes.ts";
import { setUp } from "../test/sources.ts";
import { NoteDetail } from "../notes/schema.ts";
import { NOW } from "./client-repo.ts";
import { runCommand } from "../registry.ts";
const Rows = Type.Array(
  Type.Object({ id: Type.String(), title: Type.String(), issues: Type.Array(Type.String()) }),
);
const future = { now: () => new Date(Date.parse(NOW) + 86400000) };
it("shows only live review reasons and evidence, including genuine expiry independent of skill scheduling", async () => {
  const { call } = await libraryFixture();
  const note = answer(NoteDetail, await call("li", "note.save", decision()));
  const get = async (who: string, filter = {}, time = {}) =>
    answer(Rows, await call(who, "note.health", filter, time));
  expect(await get("sam")).toMatchObject([{ issues: ["Unverified"], canEdit: false }]);
  expect(await get("ana")).toEqual([]);
  expect(
    await call("li", "suggestion.propose", {
      proposed: decision("personal"),
      source: "Friday",
      reason: "Check dates.",
    }),
  ).toMatchObject({ ok: true });
  expect(await get("li", { issue: "Suggested" })).toHaveLength(1);
  expect(await get("sam", { issue: "Suggested" })).toEqual([]);
  const target = { id: note.id, version: 1, days: 1, evidence: "People confirmed this rule." };
  await call("li", "note.verify", target);
  expect(await get("sam")).toEqual([]);
  const digest = answer(
    Type.Object({ id: Type.String() }),
    await call("sam", "routine.create", {
      name: "Weekly Context review",
      schedule: "0 9 * * 1",
      skill: "review-context",
    }),
  );
  expect(await call("sam", "routine.pause", { id: digest.id })).toMatchObject({ ok: true });
  const stale = await get("sam", { issue: "Stale", text: "Refund", type: "Decision" }, future);
  expect(stale).toMatchObject([
    { issues: ["Stale"], note: { checks: [{ evidence: target.evidence }] } },
  ]);
  expect(await get("sam", {}, future)).toEqual(stale);
  await call("li", "note.dispute", { id: note.id, version: 2, evidence: "Wrong period." });
  expect(await get("sam")).toMatchObject([{ issues: ["Disputed"] }]);
  expect(await call("li", "note.check", { id: note.id, version: 3 })).toMatchObject({ ok: false });
  expect(await get("sam")).toMatchObject([{ issues: ["Disputed"] }]);
  expect(await call("li", "note.verify", { ...target, version: 3 })).toMatchObject({
    result: { status: "Verified" },
  });
});
it("separates broken links from permission loss and reviews preserved notes without widening access or renewing them", async () => {
  const { call } = await libraryFixture();
  const a = answer(NoteDetail, await call("li", "note.save", decision()));
  const b = answer(
    NoteDetail,
    await call("li", "note.save", decision("personal", "Personal explanation")),
  );
  await call("li", "note.link", { from: b.id, to: "app:sales" });
  await call("li", "note.link", { from: b.id, to: a.id });
  const health = async (who: string, issue: string) =>
    answer(Rows, await call(who, "note.health", { issue }));
  expect(await health("li", "Broken link")).toEqual([]);
  await call("li", "app.set", { app: "sales", archived: true });
  expect(await health("li", "Broken link")).toEqual([]);
  await call("li", "app.set", { app: "sales", archived: false });
  expect(await call("li", "app.remove", { app: "sales", confirm: true })).toMatchObject({
    ok: true,
  });
  const broken = await health("li", "Broken link");
  expect(broken).toMatchObject([{ title: b.title, issues: ["Broken link"] }]);
  expect(JSON.stringify(broken)).not.toContain("app:sales");
  expect(await health("sam", "Broken link")).toEqual([]);
  const brokenId = broken[0]?.id;
  expect(await call("sam", "note.review", { brokenId })).toMatchObject({ ok: false });
  expect(await call("li", "note.review", { brokenId })).toMatchObject({ ok: true });
  expect(await health("li", "Broken link")).toEqual([]);
  const held = await health("sam", "Preserved");
  expect(held).toMatchObject([{ id: a.id, issues: ["Preserved", "Unverified"] }]);
  expect(await health("ana", "Preserved")).toEqual([]);
  expect(await call("sam", "note.review", { id: a.id, version: 2 })).toMatchObject({ ok: false });
  expect(await call("li", "note.review", { id: a.id, version: 2 })).toMatchObject({ ok: true });
  expect(await health("li", "Preserved")).toEqual([]);
  expect(await call("sam", "note.get", { id: a.id })).toMatchObject({
    result: { status: "Unverified", preserved: true },
  });
  expect(await call("ana", "note.get", { id: a.id })).toMatchObject({ ok: false });
});
it("invalidates connector evidence on a settings change and records a failed field recheck without clearing a dispute", async () => {
  const { context, repoDir, clientYaml } = await setUp();
  const { libraryDir } = await libraryFixture();
  const call = async (name: string, input: object) =>
    runCommand(name, input, { ...context, libraryDir });
  const home = "connector:shopify";
  const claim = {
    ...decision(home, "Field · created_at"),
    type: "Reference",
    body: "shopify_orders supplies stg_shopify_orders__orders.created_at.",
    onChange: true,
  };
  const { id } = answer(NoteDetail, await call("note.save", claim));
  const check = async (version: number) => call("note.check", { id, version });
  const yaml = await clientYaml();
  expect(await check(1)).toMatchObject({ result: { status: "Verified" } });
  await writeFile(
    join(repoDir, "client.yaml"),
    yaml.replace("shopify_orders:", "shopify_orders:\n    refresh_workers: 2"),
  );
  expect(await call("note.health", { issue: "Stale" })).toMatchObject({ result: [{ id }] });
  expect(await check(2)).toMatchObject({ result: { status: "Verified" } });
  await writeFile(join(repoDir, "client.yaml"), "sources: {}\n");
  expect(await check(3)).toMatchObject({ result: { status: "Disputed" } });
  await writeFile(join(repoDir, "client.yaml"), yaml);
  expect(await check(4)).toMatchObject({ ok: false });
  expect(await call("note.health", { issue: "Disputed" })).toMatchObject({ result: [{ id }] });
  const business = answer(
    NoteDetail,
    await call("note.save", { ...claim, title: "Decision", type: "Decision" }),
  );
  expect(await call("note.check", { id: business.id, version: 1 })).toMatchObject({ ok: false });
});

it("keeps a connector change stale even if its previous configuration comes back", async () => {
  const { context, repoDir, clientYaml } = await setUp();
  const { libraryDir } = await libraryFixture();
  const { loads, ...offline } = context;
  const call = async (name: string, input: object) =>
    runCommand(name, input, { ...offline, libraryDir });
  const { id } = answer(
    NoteDetail,
    await call("note.save", { ...decision("connector:shopify"), onChange: true }),
  );
  await call("note.verify", { id, version: 1, evidence: "Compared the original field mapping." });
  const before = await clientYaml();
  expect(await call("source.remove", { source: "shopify_orders" })).toMatchObject({ ok: true });
  await writeFile(join(repoDir, "client.yaml"), before);
  expect(await call("note.get", { id })).toMatchObject({ result: { status: "Stale" } });
});
