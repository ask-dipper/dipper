// The commands an app page needs besides app.get and dataset.run: input.options, and export.app's
// checks before it opens a browser. A fake Cube answers.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { Capture } from "../apps/render.ts";
import { verifyRenderToken } from "../apps/render-token.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "./client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
let repoDir: string;

// A copy of the fixture client with one more app, whose select takes its options from Cube.
const PICKER = `id: picker
title: Picker
access: { visibility: workspace }
inputs:
  channel: { type: select, options: { dimension: orders.channel } }
  region: { type: select, options: [north, south] }
  range: { type: date_range }
layout:
  - { id: notes, type: markdown, at: { x: 0, y: 0, w: 12, h: 4 }, text: Read me. }
`;

beforeAll(async () => {
  repoDir = await fixtureRepo();
  await mkdir(join(repoDir, "apps", "picker"));
  await writeFile(join(repoDir, "apps", "picker", "app.yaml"), PICKER);
});

beforeEach(() => {
  fake.members.set("everyone", [{ name: "orders.channel", kind: "dimension" }]);
});

async function run(email: string, name: string, input: unknown) {
  return runCommand(
    name,
    input,
    await contextFor({ repoDir, cube: fake.cube }, email, { name: "cli" }),
  );
}

describe("input.options", () => {
  it("lists a dimension's values with the person's groups, leaving out empty ones", async () => {
    fake.replies.push({
      annotation: {
        measures: {},
        dimensions: { "orders.channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [
        { "orders.channel": "online" },
        { "orders.channel": null },
        { "orders.channel": "web" },
      ],
    });
    expect(await run("sam@acme.com", "input.options", { app: "picker", input: "channel" })).toEqual(
      { ok: true, result: { options: ["online", "web"] } },
    );
    expect(fake.queries).toEqual([
      {
        dimensions: ["orders.channel"],
        order: [["orders.channel", "asc"]],
        limit: 1000,
        timezone: "America/New_York",
      },
    ]);
  });

  it("returns a select's own options without asking Cube", async () => {
    expect(await run("sam@acme.com", "input.options", { app: "picker", input: "region" })).toEqual({
      ok: true,
      result: { options: ["north", "south"] },
    });
    expect(fake.queries).toEqual([]);
  });
});

describe("export.app", () => {
  it("answers not_found for an app outside the person's groups, before opening a browser", async () => {
    expect(await run("sam@acme.com", "export.app", { app: "margins", format: "pdf" })).toEqual({
      ok: false,
      error: { code: "not_found", message: "There is no app margins." },
    });
  });

  it("refuses a missing component, a PDF of one component, and bad input values", async () => {
    expect(
      await run("sam@acme.com", "export.app", {
        app: "weekly-sales",
        format: "png",
        component: "nope",
      }),
    ).toEqual({
      ok: false,
      error: { code: "not_found", message: "App weekly-sales has no component nope." },
    });
    expect(
      await run("sam@acme.com", "export.app", {
        app: "weekly-sales",
        format: "pdf",
        component: "rev",
      }),
    ).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "A PDF holds the whole app. Leave out component, or ask for a PNG.",
      },
    });
    expect(
      await run("sam@acme.com", "export.app", {
        app: "weekly-sales",
        format: "png",
        inputs: { channel: "retail" },
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("passes a scoped render token without ?as= when auth is configured", async () => {
    const secret = "a-secret-with-at-least-thirty-two-characters";
    const context = await contextFor(
      {
        repoDir,
        cube: fake.cube,
        webUrl: "http://127.0.0.1:5173",
        publicUrl: "https://acme.dipper.example",
        auth: { secret, databaseUrl: "postgres://localhost/test" },
      },
      "sam@acme.com",
      { name: "web", via: "session" },
    );
    const seen: Capture[] = [];
    const reply = await runCommand(
      "export.app",
      { app: "weekly-sales", format: "png", component: "rev" },
      {
        ...context,
        capture: async (capture) => {
          seen.push(capture);
          return Promise.resolve(Buffer.from("png"));
        },
      },
    );
    expect(reply).toMatchObject({
      ok: true,
      result: { filename: "weekly-sales-rev.png", type: "image/png" },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("http://127.0.0.1:5173/apps/weekly-sales?summaryCached=1");
    expect(verifyRenderToken(secret, seen[0]?.renderToken ?? "")).toEqual({
      email: "sam@acme.com",
      scope: { kind: "app", app: "weekly-sales" },
    });
  });
});
