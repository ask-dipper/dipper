// An alias with no anchor is a problem of the file that holds it, never a throw.
import { expect, it } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkHubText } from "../hubs/files.ts";
import { readPublished } from "../pipes/published.ts";
import { appIn, formatted } from "./drafts/replay.ts";
import { checkedFile } from "./files.ts";
import { applyOp } from "./ops/apply.ts";

const BAD = "id: sales\ntitle: *t\nlayout: []\n";
const problem = [expect.stringMatching(/Unresolved alias .*: t$/)];

it("names it in an app file and a hub file", () => {
  const app = checkedFile("sales", BAD, "sunday");
  const hub = checkHubText("id: sales\ntitle: *t\napps: []\n", "sales", "sunday");
  expect(app.ok ? [] : app.problems).toEqual(problem);
  expect(hub.ok ? [] : hub.problems).toEqual(problem);
});

it("names it in a published pipe", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-alias-"));
  await mkdir(join(repoDir, "pipes"));
  await writeFile(join(repoDir, "pipes", "orders.yaml"), "hosts: *t\n");
  expect(await readPublished({ repoDir }, "orders")).toMatchObject({
    text: "hosts: *t\n",
    problems: [expect.stringContaining("doesn't read as a pipe's settings")],
  });
});

const SHARED = `id: sales
title: Sales
layout:
  - { id: one, type: markdown, text: &t Net of returns., at: { x: 0, y: 0, w: 6, h: 8 } }
  - { id: two, type: markdown, text: *t, at: { x: 6, y: 0, w: 6, h: 8 } }
`;

it("refuses an edit that takes out a value another component uses", () => {
  const doc = formatted(SHARED);
  const before = { doc, app: appIn(doc, "sunday") };
  expect(before.app).toBeDefined();
  expect(() => applyOp(before, { op: "component.remove", id: "one" }, "sunday")).toThrow(
    expect.objectContaining({ code: "invalid_input" }),
  );
});

it("reads an earlier version or a draft that holds one as an app that doesn't check", () => {
  expect(appIn(formatted(BAD), "sunday")).toBeUndefined();
});
