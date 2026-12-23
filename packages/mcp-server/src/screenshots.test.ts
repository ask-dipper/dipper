// Screenshots over MCP (concept/external-mcp.md): view.screenshot returns an image content block
// (never base64 text), respects draft privacy and webUrl gating, and custom app writes attach the
// draft screenshot automatically without failing when capture throws.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo, startFakeCube, type Capture } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, listen } from "./mcp-harness.ts";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEB_URL = "http://127.0.0.1:5173";

let port = 0;
let noWebPort = 0;
let failShotPort = 0;
let cube: Awaited<ReturnType<typeof startFakeCube>> | undefined;
const captures: Capture[] = [];

async function tempData(): Promise<string> {
  return mkdtemp(join(tmpdir(), "dipper-mcp-shot-"));
}

const McpReply = Type.Object({
  result: Type.Object({
    isError: Type.Optional(Type.Boolean()),
    content: Type.Array(
      Type.Union([
        Type.Object({ type: Type.Literal("text"), text: Type.String() }),
        Type.Object({ type: Type.Literal("image"), data: Type.String(), mimeType: Type.String() }),
      ]),
    ),
    structuredContent: Type.Optional(Type.Unknown()),
  }),
});

async function callTool(
  at: number,
  path: string,
  name: string,
  args: object,
): Promise<ReturnType<typeof Value.Parse<typeof McpReply>>> {
  const reply = await call({ port: at }, path, "tools/call", { name, arguments: args });
  return Value.Parse(McpReply, reply.body);
}

beforeAll(async () => {
  cube = await startFakeCube();
  const capture = async (shot: Capture): Promise<Buffer> => {
    captures.push(shot);
    return Promise.resolve(JPEG);
  };
  port = await listen(
    { repoDir: await fixtureRepo(), dataDir: await tempData(), webUrl: WEB_URL, cube: cube.cube },
    { capture },
  );
  noWebPort = await listen({
    repoDir: await fixtureRepo(),
    dataDir: await tempData(),
    cube: cube.cube,
  });
  failShotPort = await listen(
    { repoDir: await fixtureRepo(), dataDir: await tempData(), webUrl: WEB_URL, cube: cube.cube },
    {
      capture: async () => Promise.reject(new Error("Chromium crashed")),
    },
  );
});

afterAll(() => {
  closeServers();
  cube?.close();
});

describe("MCP screenshots and app tool descriptions", () => {
  it("gates view.screenshot on webUrl in command.list and instructions", async () => {
    const withWeb = await call({ port }, "/mcp?as=dev@acme.com&profile=developer", "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    });
    expect(JSON.stringify(withWeb.body)).toContain("view.screenshot");

    const withoutWeb = await call(
      { port: noWebPort },
      "/mcp?as=dev@acme.com&profile=developer",
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    );
    expect(JSON.stringify(withoutWeb.body)).not.toContain("view.screenshot");

    const viewList = await callTool(
      noWebPort,
      "/mcp?as=dev@acme.com&profile=developer",
      "run_read_command",
      { command: "command.list", input: { group: "view" } },
    );
    expect(JSON.stringify(viewList)).not.toContain("view.screenshot");
  });

  it("attaches draft screenshots on custom app writes and returns image blocks from view.screenshot", async () => {
    captures.length = 0;
    const dev = "/mcp?as=dev@acme.com&profile=developer";
    const created = await callTool(port, dev, "run_write_command", {
      command: "app.custom.create",
      input: { app: "shot-lab", title: "Shot Lab" },
    });
    expect(created.result.isError).toBeUndefined();
    const createdImg = created.result.content.find((item) => item.type === "image");
    expect(createdImg).toEqual({
      type: "image",
      data: JPEG.toString("base64"),
      mimeType: "image/jpeg",
    });

    const edited = await callTool(port, dev, "run_write_command", {
      command: "app.custom.edit",
      input: {
        app: "shot-lab",
        patches: [{ path: "src/App.tsx", find: "Ask Dipper", replace: "Updated copy" }],
      },
    });
    expect(edited.result.content.some((item) => item.type === "image")).toBe(true);

    // Non-owner viewer cannot capture private draft.
    const denied = await callTool(port, "/mcp?as=sam@acme.com", "run_read_command", {
      command: "view.screenshot",
      input: { app: "shot-lab", draft: true },
    });
    expect(denied.result.isError).toBe(true);

    // Direct view.screenshot returns image content block and strips base64 from text/structured.
    const direct = await callTool(port, dev, "run_read_command", {
      command: "view.screenshot",
      input: { app: "shot-lab", draft: true },
    });
    expect(direct.result.isError).toBeUndefined();
    const base64 = JPEG.toString("base64");
    const textPart = direct.result.content.find((item) => item.type === "text");
    const text = textPart?.type === "text" ? textPart.text : undefined;
    expect(text).toBeDefined();
    expect(text).not.toContain(base64);
    expect(text).toContain("The screenshot follows as an image.");
    expect(JSON.stringify(direct.result.structuredContent)).not.toContain(base64);
    expect(direct.result.content.find((item) => item.type === "image")).toEqual({
      type: "image",
      data: base64,
      mimeType: "image/jpeg",
    });
    expect(captures.some((shot) => shot.url.includes("customCapture=draft"))).toBe(true);
  });

  it("attaches a picture of the card whose code an app.edit changed, and of no other edit", async () => {
    captures.length = 0;
    const maya = "/mcp?as=maya@acme.com";
    const edit = async (op: object) =>
      callTool(port, maya, "edit_app", { app: "weekly-sales", ops: [op] });
    const plain = await edit({ op: "component.update", id: "rev", set: { title: "Revenue" } });
    expect(plain.result.content.some((item) => item.type === "image")).toBe(false);
    const coded = await callTool(port, maya, "edit_app", {
      app: "weekly-sales",
      ops: [
        {
          op: "component.code",
          name: "ring",
          files: { "index.tsx": "export default function Ring() { return <p>Ring</p>; }" },
        },
        {
          op: "component.add",
          component: {
            id: "ring",
            type: "custom",
            source: "components/ring/index.tsx",
            at: { x: 0, y: 200, w: 4, h: 6 },
          },
        },
      ],
    });
    expect(coded.result.isError).toBeUndefined();
    expect(coded.result.content.some((item) => item.type === "image")).toBe(true);
    expect(captures.map(({ component }) => component)).toEqual(["ring"]);
  });

  it("keeps custom app writes successful with a note when screenshot capture fails", async () => {
    const dev = "/mcp?as=dev@acme.com&profile=developer";
    const created = await callTool(failShotPort, dev, "run_write_command", {
      command: "app.custom.create",
      input: { app: "crash-lab", title: "Crash Lab" },
    });
    expect(created.result.isError).toBeUndefined();
    expect(
      created.result.content.some(
        (item) => item.type === "text" && item.text.includes("Draft screenshot unavailable:"),
      ),
    ).toBe(true);
  });

  it("documents app kinds clearly on get_app, create_app, edit_app, and publish_app", async () => {
    const listed = await call({ port }, "/mcp?as=dev@acme.com&profile=developer", "tools/list", {});
    const text = JSON.stringify(listed.body);
    expect(text).toContain("app.custom.get");
    expect(text).toContain("app.custom.create");
    expect(text).toContain("app.custom.edit");
    expect(text).toContain("app.workbook.create");
    expect(text).toContain("app.workbook.edit");
    expect(text).toContain("any app kind");
  });
});
