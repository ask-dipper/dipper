// The local MCP over stdio: what each profile reaches, as the person access.yaml lists.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fixtureRepo, type Config } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, describe, expect, it } from "bun:test";
import { localMcp, type LocalConnection, type LocalMcp } from "./stdio.ts";

const open: LocalMcp[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map(async (mcp) => mcp.close()));
});

/** Starts a local connection and returns a way to send one request and read its reply. */
async function connect(connection: Partial<LocalConnection> & { email: string }) {
  const repoDir = await fixtureRepo();
  // A Cube that isn't running: these tests stop before any request to it.
  const cube = { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" };
  const config: Config = { repoDir, dataDir: repoDir, cube };
  const input = new PassThrough();
  const output = new PassThrough();
  const errors: Error[] = [];
  const mcp = localMcp(
    config,
    { scope: "write", profile: "developer", ...connection },
    { input, output, logError: (error) => errors.push(error) },
  );
  open.push(mcp);
  let buffered = "";
  const waiting = new Map<number, (result: unknown) => void>();
  output.on("data", (chunk: Buffer) => {
    buffered += chunk.toString();
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      const message: unknown = JSON.parse(line);
      if (isReply(message)) {
        waiting.get(message.id)?.(message.result);
      }
    }
  });
  let id = 0;
  const request = async (method: string, params: object = {}): Promise<unknown> => {
    id += 1;
    const sent = id;
    const reply = new Promise<unknown>((resolve) => waiting.set(sent, resolve));
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: sent, method, params })}\n`);
    return reply;
  };
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  return { request, input, mcp, errors, repoDir };
}

function isReply(message: unknown): message is { id: number; result: unknown } {
  return typeof message === "object" && message !== null && "id" in message;
}

const Listed = Type.Object({ tools: Type.Array(Type.Object({ name: Type.String() })) });

function toolNames(listed: unknown): string[] {
  return Value.Parse(Listed, listed).tools.map(({ name }) => name);
}

const runRead = { name: "run_read_command" };

describe("dipper mcp over stdio", () => {
  it("lists the fixed tools, with no view when none is built", async () => {
    const { request } = await connect({ email: "dev@acme.com" });
    const listed = await request("tools/list");
    const names = toolNames(listed);
    expect(names).toContain("run_read_command");
    expect(names).toContain("run_write_command");
    expect(JSON.stringify(listed)).not.toContain("ui://dipper/view.html");
  });

  it("hides the tools that change things from a read-only connection", async () => {
    const { request } = await connect({ email: "dev@acme.com", scope: "read" });
    const names = toolNames(await request("tools/list"));
    expect(names).toContain("run_read_command");
    expect(names).not.toContain("run_write_command");
    expect(names).not.toContain("create_app");
  });

  it("reaches a developer command on the developer profile and not on the analyst one", async () => {
    const args = { command: "command.describe", input: { name: "access.list" } };
    const developer = await connect({ email: "dev@acme.com" });
    expect(
      await developer.request("tools/call", { ...runRead, arguments: args }),
    ).not.toMatchObject({ isError: true });
    const analyst = await connect({ email: "dev@acme.com", profile: "analyst" });
    expect(await analyst.request("tools/call", { ...runRead, arguments: args })).toMatchObject({
      isError: true,
    });
  });

  it("still refuses a developer command to a person without the role", async () => {
    const { request } = await connect({ email: "sam@acme.com" });
    const called = await request("tools/call", {
      ...runRead,
      arguments: { command: "access.list" },
    });
    expect(called).toMatchObject({ isError: true });
  });

  it("applies a role change on the next tool call without reconnecting", async () => {
    const { request, repoDir } = await connect({ email: "dev@acme.com" });
    const listPeople = async () =>
      request("tools/call", { ...runRead, arguments: { command: "access.list" } });
    expect(await listPeople()).toHaveProperty("structuredContent.result.people", expect.any(Array));

    await writeFile(
      join(repoDir, "access.yaml"),
      "people: [{ email: dev@acme.com, role: viewer }]\n",
    );
    const denied = await listPeople();
    expect(denied).toMatchObject({ isError: true });
    expect(denied).toHaveProperty("content.0.text", expect.stringMatching(/^forbidden: /u));
  });

  it("settles closed when the host closes the input", async () => {
    const { input, mcp } = await connect({ email: "dev@acme.com" });
    input.end();
    const completion: Promise<unknown> = mcp.closed;
    expect(await completion).toBeUndefined();
  });
});
