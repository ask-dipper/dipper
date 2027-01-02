// The local MCP stays connected while access.yaml changes, so each call checks access again.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import { fixtureRepo, memoryStores } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, expect, it } from "bun:test";
import { localMcp } from "./stdio.ts";

const open: ReturnType<typeof localMcp>[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map(async (mcp) => mcp.close()));
});

/** No test makes the server report a failure of its own. */
function fail(error: unknown): never {
  throw error;
}

const Reply = Type.Object({ id: Type.Number() });

/** Connects on the developer profile, by default as Sam, a viewer. */
async function connect(email = "sam@acme.com") {
  const repoDir = await fixtureRepo();
  const input = new PassThrough();
  const output = new PassThrough();
  const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
  const stores = memoryStores(fail, { testAudit: true });
  const mcp = localMcp(
    { repoDir, dataDir: repoDir, cube },
    { email, scope: "write", profile: "developer" },
    { input, output, stores, report: fail, logError: fail },
  );
  open.push(mcp);
  const waiting = new Map<number, (reply: unknown) => void>();
  let buffered = "";
  output.on("data", (chunk: Buffer) => {
    const lines = (buffered + chunk.toString()).split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      const reply: unknown = JSON.parse(line);
      if (Value.Check(Reply, reply)) {
        waiting.get(reply.id)?.(reply);
      }
    }
  });
  const send = (message: object) =>
    input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  let id = 0;
  const request = async (method: string, params: object): Promise<unknown> => {
    id += 1;
    const reply = new Promise<unknown>((resolve) => waiting.set(id, resolve));
    send({ id, method, params });
    return reply;
  };
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  send({ method: "notifications/initialized" });
  const read = async (command: string) =>
    JSON.stringify(
      await request("tools/call", { name: "run_read_command", arguments: { command } }),
    );
  const setAccess = async (people: string) =>
    writeFile(join(repoDir, "access.yaml"), `people: [${people}]\n`);
  /** Closes the host's end, and resolves once the server has stopped and sent its last reply. */
  const leave = async () => {
    input.end();
    await mcp.closed;
    output.end();
    await finished(output);
    return "stopped";
  };
  return { request, send, read, setAccess, leave };
}

it("refuses every tool and skill prompt once the person is removed", async () => {
  const { request, read, setAccess } = await connect();
  const recap = async () =>
    JSON.stringify(await request("prompts/get", { name: "promotion-recap" }));
  expect(await recap()).toContain("<skill ");
  await setAccess("{ email: dev@acme.com, role: developer }");
  expect(await read("calendar.get")).toContain("forbidden");
  expect(await recap()).not.toContain("<skill ");
});

it("answers the requests under way after the host closes its end", async () => {
  const { read, leave } = await connect();
  const answer = read("app.list");
  const left = leave();
  expect(await Promise.race([answer, left])).toContain('"result"');
  await left;
});

it("doesn't wait for a request the host cancelled", async () => {
  const { send, leave } = await connect();
  const params = { name: "run_read_command", arguments: { command: "app.list" } };
  send({ id: 99, method: "tools/call", params });
  send({ method: "notifications/cancelled", params: { requestId: 99 } });
  expect(await leave()).toBe("stopped");
});
