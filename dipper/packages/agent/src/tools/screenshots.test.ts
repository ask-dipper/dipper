import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo, startFakeCube, type Capture } from "@dipper/core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { testAgent } from "../test/fixtures.ts";
import { messageText } from "../content/blocks.ts";

const MAYA = "maya@acme.com";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const BASE64 = JPEG.toString("base64");
const repoDir = await fixtureRepo();
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

function command(name: string, input: JsonObject) {
  return fauxAssistantMessage(fauxToolCall("run_command", { command: name, input }), {
    stopReason: "toolUse",
  });
}

async function customWrites(options: { textOnly?: boolean; crash?: boolean } = {}) {
  await using data = await mkdtempDisposable(join(tmpdir(), "custom-shots-"));
  const seen: Message[][] = [];
  const captures: Capture[] = [];
  const app = "sales-lab";
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    dataDir: data.path,
    models: [{ id: "faux-1", input: options.textOnly === true ? ["text"] : ["text", "image"] }],
    responses: [
      command("command.describe", { name: "app.custom.create" }),
      command("app.custom.create", { app, title: "Sales Lab" }),
      command("app.custom.edit", {
        app,
        files: { "src/App.tsx": "export default function App(){return <main>Updated</main>}" },
      }),
      (context) => {
        seen.push(context.messages);
        return fauxAssistantMessage("Done.");
      },
    ],
    capture: async (capture) => {
      captures.push(capture);
      if (options.crash === true) {
        throw new Error("Browser closed");
      }
      return Promise.resolve(JPEG);
    },
  });
  const { id } = await agent.create(MAYA);
  await agent.send(MAYA, id, { text: "Build and revise a custom sales lab." });
  await agent.idle(MAYA, id);
  await agent.close();
  const messages = seen.at(-1) ?? [];
  const text = messages
    .flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : []))
    .join("");
  return { captures, messages, text };
}

it("preserves the successful edit if the screenshot fails", async () => {
  const { text } = await customWrites({ crash: true });
  expect(text).toMatch(/Draft screenshot of \S+ unavailable/u);
  expect(text).toContain('"version":2');
});

it("skips automatic capture for a text-only model", async () => {
  const { captures, text } = await customWrites({ textOnly: true });
  expect(captures).toHaveLength(0);
  expect(text).toContain('"version":2');
});

it("shows the model a fresh draft picture after each custom app write", async () => {
  const { captures, messages, text } = await customWrites();
  expect(captures.map((c) => c.url)).toEqual(
    Array<string>(2).fill(
      "http://127.0.0.1:5173/apps/sales-lab?customCapture=draft&as=maya%40acme.com",
    ),
  );
  expect(
    messages.flatMap((m) =>
      m.role === "toolResult" ? m.content.filter((c) => c.type === "image") : [],
    ),
  ).toHaveLength(2);
  expect(text).not.toContain(BASE64);
});

it("captures nothing for a conversation on a text-only model, whatever the regular model reads", async () => {
  const captures: Capture[] = [];
  let told = "";
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    models: [
      { id: "faux-1", input: ["text", "image"] },
      { id: "blind", input: ["text"] },
    ],
    router: {
      fast: "faux/blind",
      sampleRate: 1,
      decide: async () => Promise.resolve({ ok: true, probabilities: { needs_frontier: 0 } }),
    },
    responses: [
      command("view.screenshot", { app: "weekly-sales" }),
      ({ messages }) => {
        const last = messages.at(-1);
        told = last?.role === "toolResult" ? messageText(last.content) : "";
        return fauxAssistantMessage("Done.");
      },
    ],
    capture: async (capture) => {
      captures.push(capture);
      return Promise.resolve(JPEG);
    },
  });
  const { id } = await agent.create(MAYA);
  await agent.send(MAYA, id, { text: "How does Weekly sales look?" });
  await agent.idle(MAYA, id);
  await agent.close();
  expect(captures).toEqual([]);
  expect(told).toContain("not_set_up");
});
