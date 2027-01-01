import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import type { Capture } from "../apps/render.ts";
import { draftsRepo } from "../test/drafts-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

it("stops the browser when the person stops waiting for the file", async () => {
  const captures: Capture[] = [];
  const repo = await draftsRepo(fake.cube);
  const { signal } = new AbortController();
  const result = await runCommand(
    "export.app",
    { app: "sales", format: "pdf" },
    {
      ...repo.as("li@acme.com"),
      webUrl: "http://127.0.0.1:5173",
      signal,
      capture: async (capture) => {
        captures.push(capture);
        return Promise.resolve(Buffer.from("%PDF-"));
      },
    },
  );
  expect(result).toMatchObject({ ok: true });
  expect(captures[0]?.signal).toBe(signal);
});

const TABLES = `id: sales
title: Orders
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: left, type: table, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals }
  - { id: right, type: table, at: { x: 6, y: 0, w: 6, h: 8 }, dataset: totals }
`;

it("shares a file's rows between its tables, and gives one table all of them", async () => {
  const rows: (string | null)[] = [];
  const repo = await draftsRepo(fake.cube, TABLES);
  const context = {
    ...repo.as("li@acme.com"),
    webUrl: "http://127.0.0.1:5173",
    capture: async ({ url }: Capture) => {
      rows.push(new URL(url).searchParams.get("fileRows"));
      return Promise.resolve(Buffer.from("%PDF-"));
    },
  };
  await runCommand("export.app", { app: "sales", format: "pdf" }, context);
  await runCommand("export.app", { app: "sales", component: "left", format: "png" }, context);
  // An AI model looks at the page as people see it, at a size it can take in.
  await runCommand("view.screenshot", { app: "sales" }, context);
  expect(rows).toEqual(["100", "200", null]);
});

const DECK = `id: sales
title: Orders
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
datasets:
  totals: { measures: [orders.count] }
layout: []
slides:
  version: 1
  slides:
    - id: s1
      elements:
        - id: count
          kind: text
          at: { x: 0, y: 0, w: 600, h: 80 }
          content: "Sold {{totals.orders.count}} orders"
`;

it("puts the deck's own numbers in a PowerPoint", async () => {
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  fake.replies.push(
    cubeReply([{ "orders.count": "1234" }], { measures: { "orders.count": "Orders" } }),
  );
  const repo = await draftsRepo(fake.cube, DECK);
  await writeFile(join(repo.repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  const result = await repo.run("li@acme.com", "export.app", { app: "sales", format: "pptx" });
  expect(result).toMatchObject({ ok: true });
  const base64 = /"base64":"([^"]+)"/u.exec(JSON.stringify(result))?.[1] ?? "";
  expect(Buffer.from(base64, "base64").toString()).toContain("Sold 1,234 orders");
});
