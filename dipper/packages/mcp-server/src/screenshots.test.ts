// Screenshots over MCP (concept/external-mcp.md): view.screenshot returns an image content block
// (never base64 text), respects draft privacy and webUrl gating, and custom app writes attach the
// draft screenshot automatically without failing when capture throws.
import {
  callLine,
  crashSite,
  doneLine,
  fakeSandbox,
  fixtureRepo,
  startFakeCube,
  type Capture,
} from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, dataDir, initialize, listen, loggedErrors } from "./mcp-harness.ts";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEB_URL = "http://127.0.0.1:5173";

let port = 0;
let noWebPort = 0;
let failShotPort = 0;
let cube: Awaited<ReturnType<typeof startFakeCube>> | undefined;
const captures: Capture[] = [];

let steps: readonly { readonly command: string; readonly input: object }[] = [];
let scriptError: string | undefined;
/** Runs `steps` as the script, whatever its code says. */
const scripts = fakeSandbox(async (run) => {
  await run.read();
  for (const { command, input } of steps) {
    run.write(callLine(command, input));
    await run.read();
  }
  run.write(doneLine(scriptError === undefined ? { answer: "Done." } : { error: scriptError }));
});

const DEV = "/mcp?as=dev@acme.com&profile=developer";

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
  const reply = await call(at, path, "tools/call", { name, arguments: args });
  return Value.Parse(McpReply, reply.body);
}

beforeAll(async () => {
  cube = await startFakeCube();
  const capture = async (shot: Capture): Promise<Buffer> => {
    captures.push(shot);
    return Promise.resolve(JPEG);
  };
  port = await listen(
    { repoDir: await fixtureRepo(), dataDir: await dataDir(), webUrl: WEB_URL, cube: cube.cube },
    capture,
    scripts,
  );
  noWebPort = await listen({
    repoDir: await fixtureRepo(),
    dataDir: await dataDir(),
    cube: cube.cube,
  });
  failShotPort = await listen(
    { repoDir: await fixtureRepo(), dataDir: await dataDir(), webUrl: WEB_URL, cube: cube.cube },
    async () => Promise.reject(new Error("Chromium crashed")),
  );
});

afterAll(() => {
  closeServers();
  cube?.close();
});

describe("MCP screenshots", () => {
  it("gates view.screenshot on webUrl in command.list and instructions", async () => {
    const withWeb = await initialize(port, DEV);
    expect(JSON.stringify(withWeb.body)).toContain("view.screenshot");

    const withoutWeb = await initialize(noWebPort, DEV);
    expect(JSON.stringify(withoutWeb.body)).not.toContain("view.screenshot");

    const viewList = await callTool(noWebPort, DEV, "run_read_command", {
      command: "command.list",
      input: { group: "view" },
    });
    expect(JSON.stringify(viewList)).not.toContain("view.screenshot");
  });

  it("attaches draft screenshots on custom app writes and returns image blocks from view.screenshot", async () => {
    captures.length = 0;
    const created = await callTool(port, DEV, "run_write_command", {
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

    const edited = await callTool(port, DEV, "run_write_command", {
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
    const direct = await callTool(port, DEV, "run_read_command", {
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
    const edit = async (...ops: object[]) =>
      callTool(port, maya, "run_write_command", {
        command: "app.edit",
        input: { app: "weekly-sales", ops },
      });
    const plain = await edit({ op: "component.update", id: "rev", set: { title: "Revenue" } });
    expect(plain.result.content.some((item) => item.type === "image")).toBe(false);
    const coded = await edit(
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
    );
    expect(coded.result.isError).toBeUndefined();
    expect(coded.result.content.some((item) => item.type === "image")).toBe(true);
    expect(captures.map(({ component }) => component)).toEqual(["ring"]);
  });

  const runSteps = async () =>
    callTool(port, DEV, "run_write_command", { code: "pass" }).then(({ result }) => result);
  const create = (app: string) => ({
    command: "app.custom.create",
    input: { app, title: "Scripted" },
  });

  it("attaches one picture of each custom app a script wrote", async () => {
    captures.length = 0;
    const patches = [{ path: "src/App.tsx", find: "Ask Dipper", replace: "Updated copy" }];
    steps = [
      create("script-one"),
      { command: "app.custom.edit", input: { app: "script-one", patches } },
      create("script-two"),
    ];
    const { isError, content } = await runSteps();
    expect(isError).toBeUndefined();
    expect(content.filter((item) => item.type === "image")).toHaveLength(2);
    expect(captures).toHaveLength(2);
    const named = content.slice(-4).map((item) => (item.type === "text" ? item.text : item.type));
    expect(named).toEqual([
      "The next picture is of script-one's draft.",
      "image",
      "The next picture is of script-two's draft.",
      "image",
    ]);
  });

  it("attaches at most 4 pictures after a script, and names the apps left out", async () => {
    captures.length = 0;
    steps = ["a", "b", "c", "d", "e"].map((letter) => create(`many-${letter}`));
    const { content } = await runSteps();
    expect(content.filter((item) => item.type === "image")).toHaveLength(4);
    expect(JSON.stringify(content)).toContain("No picture was taken of many-a.");
  });

  it("attaches no picture to a script that failed", async () => {
    captures.length = 0;
    steps = [create("script-broken")];
    scriptError = "Oops.";
    const { isError } = await runSteps();
    scriptError = undefined;
    expect(isError).toBe(true);
    expect(captures).toHaveLength(0);
  });

  it("logs a command that broke, and answers with the reference its log line has", async () => {
    loggedErrors.length = 0;
    const { result } = await callTool(failShotPort, DEV, "run_read_command", {
      command: "view.screenshot",
      input: { app: "margins" },
    });
    expect(result.isError).toBe(true);
    const text = JSON.stringify(result.content);
    expect(text).toContain("Dipper itself broke while running view.screenshot.");
    expect(loggedErrors.map(({ message }) => message)).toEqual(["Chromium crashed"]);
    const { command, reference } = crashSite(loggedErrors[0]);
    expect(command).toBe("view.screenshot");
    expect(text).toContain(reference ?? "no reference");
  });

  it("keeps custom app writes successful with a note when screenshot capture fails", async () => {
    const created = await callTool(failShotPort, DEV, "run_write_command", {
      command: "app.custom.create",
      input: { app: "crash-lab", title: "Crash Lab" },
    });
    expect(created.result.isError).toBeUndefined();
    expect(
      created.result.content.some(
        (item) =>
          item.type === "text" && item.text.includes("Draft screenshot of crash-lab unavailable:"),
      ),
    ).toBe(true);
  });
});
