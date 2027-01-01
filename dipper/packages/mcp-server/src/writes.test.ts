// The MCP tools that change things: an app made and edited in a draft and published, and any
// write command by name. A caller who only reads changes nothing, and a personal token that only
// reads doesn't see them.
import { fixtureRepo, startFakeCube } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, dataDir, listen } from "./mcp-harness.ts";

const PUBLIC_URL = "https://dipper.example.ts.net";
const NO_CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
/** The endpoint behind a public address, with no Cube to reach. */
let port = 0;
let repoDir = "";
let cube: Awaited<ReturnType<typeof startFakeCube>> | undefined;

beforeAll(async () => {
  repoDir = await fixtureRepo();
  port = await listen({ repoDir, dataDir: await dataDir(), publicUrl: PUBLIC_URL, cube: NO_CUBE });
  cube = await startFakeCube();
});

afterAll(() => {
  closeServers();
  cube?.close();
});

/** Calls a tool as the person, and returns the reply's JSON-RPC body. */
async function callTool(
  path: string,
  name: string,
  args: object,
  at: number = port,
): Promise<unknown> {
  const reply = await call(at, path, "tools/call", { name, arguments: args });
  return reply.body;
}

const MAYA = "/mcp?as=maya@acme.com";
const READS_ONLY = "/mcp?as=maya@acme.com&scope=read";
/** A personal API token that only reads, as Claude Code sends. */
const READ_TOKEN = "/mcp?as=maya@acme.com&scope=read&via=token";

const READ_TOOLS = ["discover", "query", "get_app", "run_read_command"];

const ToolNames = Type.Object({
  result: Type.Object({ tools: Type.Array(Type.Object({ name: Type.String() })) }),
});

/** The names of the tools the caller sees. */
async function toolNames(path: string): Promise<string[]> {
  const reply = await call(port, path, "tools/list", {});
  return Value.Parse(ToolNames, reply.body).result.tools.map(({ name }) => name);
}

const toolError = (text: string) => ({
  result: { isError: true, content: [{ type: "text", text }] },
});

describe("which tools a caller sees", () => {
  it("shows a personal token that only reads the read tools alone", async () => {
    expect(await toolNames(READ_TOKEN)).toEqual(READ_TOOLS);
  });
});

describe("the MCP tools that change things", () => {
  it("takes one command or a script, and says when code runs aren't set up", async () => {
    const either = toolError(
      "invalid_input: Pass a command name and its input, or code, not both.",
    );
    for (const name of ["run_read_command", "run_write_command"]) {
      expect(await callTool(MAYA, name, {})).toMatchObject(either);
      expect(await callTool(MAYA, name, { command: "app.list", code: "pass" })).toMatchObject(
        either,
      );
      const run = await callTool(MAYA, name, { code: "pass" });
      expect(run).toHaveProperty("result.isError", true);
      expect(JSON.stringify(run)).toContain("not_set_up: Code runs");
    }
    expect(await callTool(READS_ONLY, "run_write_command", { code: "pass" })).toHaveProperty(
      "result.isError",
      true,
    );
  });
});
