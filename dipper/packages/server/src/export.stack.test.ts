// export.app and view.screenshot end to end: the web server draws the fixture app over the local
// Cube, and Chromium captures it once the page marks itself ready.
import { mkdtempDisposable } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryStores,
  Screenshot,
  readTestStack,
  runCommand,
  type Config,
} from "@dipper/core";
import { ExportedFile } from "@dipper/core/browser";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { resultOf } from "../test/envelope.ts";
import { inputs, isolatedDirs } from "../test/export-harness.ts";
import { portOf } from "../test/http-harness.ts";
import { startServer } from "./server.ts";

const settings = readTestStack();
const stores = memoryStores(() => undefined, { testAudit: true });

let server: Server;
let config: Config;

beforeAll(async () => {
  // Port 0 picks a free port; export.app then opens pages on the port the server got.
  server = await startServer({ ...settings, webUrl: "http://127.0.0.1:0" }, { dev: false, stores });
  const port = portOf(server);
  config = { ...settings, webUrl: `http://127.0.0.1:${String(port)}` };
}, 60_000);

afterAll(() => {
  server.close();
});

async function exportAs(email: string, input: object) {
  return runCommand(
    "export.app",
    input,
    await contextFor(config, email, { name: "cli", via: "process", scope: "write" }, { stores }),
  );
}

async function exported(email: string, input: object) {
  const file = resultOf(ExportedFile, await exportAs(email, input));
  return { ...file, bytes: Buffer.from(file.base64, "base64") };
}

describe("export.app", () => {
  it("renders the app as a PDF once the page is ready", async () => {
    const file = await exported("sam@acme.com", { app: "weekly-sales", inputs, format: "pdf" });
    expect(file).toMatchObject({ filename: "weekly-sales.pdf", type: "application/pdf" });
    expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
  }, 120_000);

  it("renders the app, and one component, as PNGs", async () => {
    const app = await exported("sam@acme.com", { app: "weekly-sales", inputs, format: "png" });
    const tile = await exported("sam@acme.com", {
      app: "weekly-sales",
      inputs,
      format: "png",
      component: "rev",
    });
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(app).toMatchObject({ filename: "weekly-sales.png", type: "image/png" });
    expect(app.bytes.subarray(0, 4)).toEqual(signature);
    expect(tile.filename).toBe("weekly-sales-rev.png");
    expect(tile.bytes.subarray(0, 4)).toEqual(signature);
    // The tile is a part of the page, so its image is smaller.
    expect(tile.bytes.length).toBeLessThan(app.bytes.length);
  }, 120_000);

  it("answers not_found for an app outside the person's groups", async () => {
    expect(await exportAs("sam@acme.com", { app: "margins", format: "pdf" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });
});

describe("view.screenshot", () => {
  it("draws the app and one component as JPEGs small enough for the AI model", async () => {
    const context = await contextFor(config, "sam@acme.com", { name: "chat" });
    const sizes: number[] = [];
    for (const input of [
      { app: "weekly-sales", inputs },
      { app: "weekly-sales", inputs, component: "rev" },
    ]) {
      const shot = resultOf(Screenshot, await runCommand("view.screenshot", input, context));
      const bytes = Buffer.from(shot.base64, "base64");
      expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(bytes.length).toBeLessThanOrEqual(1_500_000);
      sizes.push(bytes.length);
    }
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
  }, 120_000);
});

/** Fails unless its frame measures the card's body, which a capture at 2x once halved. */
const MEASURES = `import type { ComponentProps } from "@dipper/component-sdk";
export default function Measures({ data, size }: ComponentProps) {
  if (size.height < 150) throw new Error("The body is " + size.height + " pixels tall.");
  return <p>{data?.rows.length} rows</p>;
}`;

it("draws a custom component at its full size, and refuses to publish one that throws", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "custom-component-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const context = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
      { stores },
    );
    const app = "weekly-sales";
    const edit = async (ops: readonly object[]) => runCommand("app.edit", { app, ops }, context);
    const code = (text: string) => ({
      op: "component.code",
      name: "measures",
      files: { "index.tsx": text },
    });
    const component = {
      id: "measures",
      type: "custom",
      source: "components/measures/index.tsx",
      dataset: "by_channel",
      at: { x: 0, y: 200, w: 6, h: 14 },
    };
    expect(await edit([code(MEASURES), { op: "component.add", component }])).toMatchObject({
      ok: true,
      result: { problems: [] },
    });
    expect(await runCommand("draft.publish", { kind: "app", name: app }, context)).toMatchObject({
      ok: true,
    });
    await edit([code('export default function Broken() { throw new Error("No good"); }')]);
    const refused = await runCommand("draft.publish", { kind: "app", name: app }, context);
    expect(JSON.stringify(refused)).toContain("measures doesn't draw: No good");
  } finally {
    preview.close();
  }
}, 120_000);

it("gives each slide a page of its own, and pictures a draft deck as the draft has it", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "deck-export-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false, stores });
  try {
    const context = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
      { stores },
    );
    const app = "deck";
    const run = async (name: string, input: object) => runCommand(name, input, context);
    const shot = async () =>
      resultOf(Screenshot, await run("view.screenshot", { app, draft: true })).base64.length;
    await run("app.create", { app, title: "Deck", kind: "slides" });
    const one = await shot();
    await run("app.edit", { app, ops: [{ op: "slide.add", slide: { id: "s2", elements: [] } }] });
    expect(await shot()).toBeGreaterThan(one);

    await run("draft.publish", { kind: "app", name: app });
    const file = async (input: object) =>
      Buffer.from(
        resultOf(ExportedFile, await run("export.app", { app, ...input })).base64,
        "base64",
      );
    const pdf = (await file({ format: "pdf" })).toString("latin1");
    expect(pdf.match(/\/Type \/Page\b/gu)).toHaveLength(2);
    // A PNG's width and height, at two pixels for each of the slide's 1600 by 900.
    const png = await file({ format: "png", slide: "s1" });
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([3200, 1800]);
  } finally {
    preview.close();
  }
}, 120_000);
