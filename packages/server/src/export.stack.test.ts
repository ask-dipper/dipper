// export.app and view.screenshot end to end: the web server draws the fixture app over the local
// Cube, and Chromium captures it once the page marks itself ready.
import { cp, mkdir, mkdtemp, mkdtempDisposable, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryLedger,
  Screenshot,
  readTestStack,
  runCommand,
  type Config,
  type SummaryWriter,
} from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { portOf } from "../test/http-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { startServer } from "./server.ts";

const settings = readTestStack();

async function isolatedDirs(root: string): Promise<{ dataDir: string; repoDir: string }> {
  const dataDir = join(root, "data");
  const repoDir = join(root, "repo");
  const gitDir = join(settings.repoDir, ".git");
  await mkdir(dataDir, { recursive: true });
  await cp(settings.repoDir, repoDir, {
    recursive: true,
    filter: (source) => source !== gitDir,
  });
  return { dataDir, repoDir };
}

const File = Type.Object({ filename: Type.String(), type: Type.String(), base64: Type.String() });
// Three weeks of Acme's made-up orders (`pnpm acme`).
const inputs = { range: { operator: "between", start: "2025-02-24", end: "2025-03-16" } };

let server: Server;
let config: Config;

beforeAll(async () => {
  // Port 0 picks a free port; export.app then opens pages on the port the server got.
  server = await startServer({ ...settings, webUrl: "http://127.0.0.1:0" }, { dev: false });
  const port = portOf(server);
  config = { ...settings, webUrl: `http://127.0.0.1:${String(port)}` };
}, 60_000);

afterAll(() => {
  server.close();
});

async function exportAs(email: string, input: object) {
  return runCommand("export.app", input, await contextFor(config, email, { name: "cli" }));
}

async function exported(email: string, input: object) {
  const envelope = await exportAs(email, input);
  if (!envelope.ok || !Value.Check(File, envelope.result)) {
    throw new Error(`export.app failed: ${JSON.stringify(envelope)}`);
  }
  return { ...envelope.result, bytes: Buffer.from(envelope.result.base64, "base64") };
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
    const Shot = Type.Object({ mimeType: Type.Literal("image/jpeg"), base64: Type.String() });
    const context = await contextFor(config, "sam@acme.com", { name: "chat" });
    const sizes: number[] = [];
    for (const input of [
      { app: "weekly-sales", inputs },
      { app: "weekly-sales", inputs, component: "rev" },
    ]) {
      const envelope = await runCommand("view.screenshot", input, context);
      if (!envelope.ok || !Value.Check(Shot, envelope.result)) {
        throw new Error(`view.screenshot failed: ${JSON.stringify(envelope)}`);
      }
      const bytes = Buffer.from(envelope.result.base64, "base64");
      expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(bytes.length).toBeLessThanOrEqual(1_500_000);
      sizes.push(bytes.length);
    }
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
  }, 120_000);
});

it("summarizes Acme's chart in a private draft with real rows and a Chromium capture", async () => {
  await using privateRoot = await mkdtempDisposable(join(tmpdir(), "summary-draft-"));
  const { dataDir, repoDir } = await isolatedDirs(privateRoot.path);
  const local = { ...settings, dataDir, repoDir, webUrl: "http://127.0.0.1:0" };
  const preview = await startServer(local, { dev: false });
  try {
    const ctx = await contextFor(
      { ...local, webUrl: `http://127.0.0.1:${String(portOf(preview))}` },
      "maya@acme.com",
      { name: "web", via: "picker" },
    );
    const app = "weekly-sales";
    const component = {
      id: "briefing",
      type: "dynamic_summary",
      prompt: "Describe the weekly trend.",
      context: ["rev_trend"],
      screenshots: true,
      refresh: { kind: "manual" },
    };
    const edited = await runCommand(
      "app.edit",
      { app, ops: [{ op: "component.add", component }] },
      ctx,
    );
    expect(edited).toMatchObject({ ok: true, result: { problems: [] } });
    const calls: Parameters<SummaryWriter["generate"]>[0][] = [];
    const summaryWriter: SummaryWriter = {
      model: "test/fast",
      supportsImages: true,
      generate: async (input) => {
        calls.push(input);
        return Promise.resolve({
          text: "**Weekly sales**",
          usage: {
            costUsd: 0,
            inputTokens: 1,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        });
      },
    };
    const target = { app, component: component.id, inputs, draft: true };
    const result = await runCommand("app.summary", target, {
      ...ctx,
      summaryWriter,
      ledger: memoryLedger(),
    });
    expect(result).toMatchObject({ ok: true, result: { text: "**Weekly sales**" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.data).toContain("sales.net_revenue");
    expect(calls[0]?.data).not.toContain("orders.average_order_value");
    expect(calls[0]?.images).toHaveLength(1);
    expect(calls[0]?.images[0]).toStartWith("/9j/");
    expect(await runCommand("app.summary.get", target, ctx)).toEqual(result);
  } finally {
    preview.close();
  }
}, 120_000);

describe("hosted mode (render tokens)", () => {
  let hostedRoot = "";
  let hostedServer: Server | undefined;
  let hostedConfig: Config;

  beforeAll(async () => {
    const auth = {
      secret: "hosted-stack-test-secret-with-32-plus-chars",
      databaseUrl: settings.databaseUrl,
    };
    hostedRoot = await mkdtemp(join(tmpdir(), "hosted-export-"));
    const { dataDir, repoDir } = await isolatedDirs(hostedRoot);
    hostedServer = await startServer(
      {
        ...settings,
        dataDir,
        repoDir,
        webUrl: "http://127.0.0.1:0",
        publicUrl: "https://acme.dipper.example",
        auth,
      },
      { dev: false, signIn: fakeSignIn({ methods: ["email"] }) },
    );
    const port = portOf(hostedServer);
    hostedConfig = {
      ...settings,
      dataDir,
      repoDir,
      webUrl: `http://127.0.0.1:${String(port)}`,
      publicUrl: "https://acme.dipper.example",
      auth,
    };
  }, 60_000);

  afterAll(async () => {
    hostedServer?.close();
    if (hostedRoot !== "") {
      await rm(hostedRoot, { recursive: true, force: true });
    }
  });

  it("draws the current custom draft in its sandbox rather than a blank frame", async () => {
    const context = await contextFor(hostedConfig, "maya@acme.com", { name: "chat" });
    const app = "preview-lab";
    const pictures = new Set<string>();
    for (const color of ["red", "blue"]) {
      const files = {
        "src/App.tsx": `export default function App(){return <main style={{background: "${color}",height:"100vh"}}>Sales</main>}`,
      };
      const write =
        color === "red"
          ? await runCommand("app.custom.create", { app, title: "Preview Lab", files }, context)
          : await runCommand("app.custom.edit", { app, files }, context);
      expect(write).toMatchObject({ ok: true });
      const shot = await runCommand("view.screenshot", { app, draft: true }, context);
      if (!shot.ok || !Value.Check(Screenshot, shot.result)) {
        throw new Error(`Custom screenshot failed: ${JSON.stringify(shot)}`);
      }
      pictures.add(shot.result.base64);
    }
    expect(pictures.size).toBe(2);
  }, 120_000);

  it("renders export.app and view.screenshot with a render cookie when the picker is off", async () => {
    const pdf = await runCommand(
      "export.app",
      { app: "weekly-sales", inputs, format: "pdf" },
      await contextFor(hostedConfig, "sam@acme.com", { name: "web", via: "session" }),
    );
    if (!pdf.ok || !Value.Check(File, pdf.result)) {
      throw new Error(`hosted export.app failed: ${JSON.stringify(pdf)}`);
    }
    expect(Buffer.from(pdf.result.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");

    const Shot = Type.Object({ mimeType: Type.Literal("image/jpeg"), base64: Type.String() });
    const shot = await runCommand(
      "view.screenshot",
      { app: "weekly-sales", inputs, component: "rev" },
      await contextFor(hostedConfig, "sam@acme.com", { name: "chat" }),
    );
    if (!shot.ok || !Value.Check(Shot, shot.result)) {
      throw new Error(`hosted view.screenshot failed: ${JSON.stringify(shot)}`);
    }
    expect(Buffer.from(shot.result.base64, "base64").subarray(0, 3)).toEqual(
      Buffer.from([0xff, 0xd8, 0xff]),
    );
  }, 120_000);
});
