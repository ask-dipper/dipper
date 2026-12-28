// The local MCP stays connected while access.yaml changes, so each call checks access again.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fixtureRepo, memoryBrandContext, memoryStores } from "@dipper/core";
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

const CONTACT = "jules@example.org or +1 202-555-0142";

/** Connects on the developer profile, by default as Sam, a viewer. */
async function connect(email = "sam@acme.com") {
  const repoDir = await fixtureRepo();
  const brandContext = memoryBrandContext(`Contact ${CONTACT}.`);
  const input = new PassThrough();
  const output = new PassThrough();
  const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
  open.push(
    localMcp(
      { repoDir, dataDir: repoDir, cube },
      { email, scope: "write", profile: "developer" },
      {
        input,
        output,
        stores: { ...memoryStores(fail, { testAudit: true }), brandContext },
        report: fail,
        logError: fail,
      },
    ),
  );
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
  const started = await request("initialize", {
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
  return { request, read, setAccess, started, brandContext };
}

it("still refuses a write through the read tool after the person becomes a developer", async () => {
  const { read, setAccess } = await connect();
  expect(await read("routine.create")).toContain("unknown_command");
  await setAccess("{ email: sam@acme.com, role: developer }");
  expect(await read("access.list")).toContain("sam@acme.com");
  expect(await read("routine.create")).toContain(
    "routine.create isn't a read command. Run it with run_write_command.",
  );
});

it("refuses every tool and skill prompt once the person is removed", async () => {
  const { request, read, setAccess } = await connect();
  const recap = async () =>
    JSON.stringify(await request("prompts/get", { name: "promotion-recap" }));
  expect(await recap()).toContain("<skill ");
  await setAccess("{ email: dev@acme.com, role: developer }");
  expect(await read("calendar.get")).toContain("forbidden");
  expect(await recap()).not.toContain("<skill ");
});

it("keeps contacts out of lasting instructions and checks pii on each context.get", async () => {
  const { started, read, setAccess } = await connect("dev@acme.com");
  const masked = "Contact [email] or [phone]";
  expect(JSON.stringify(started)).toContain(masked);
  expect(JSON.stringify(started)).not.toContain(CONTACT);
  expect(await read("context.get")).toContain(CONTACT);
  await setAccess("{ email: dev@acme.com, role: developer }");
  const after = await read("context.get");
  expect(after).toContain(masked);
  expect(after).not.toContain(CONTACT);
});

it("won't let an admin with pii publish the masked brief from local instructions", async () => {
  const { request, brandContext } = await connect("maya@acme.com");
  const saved = async () => (await brandContext.latest())?.text ?? "";
  const publish = async (text: string) =>
    request("tools/call", {
      name: "run_write_command",
      arguments: { command: "context.publish", input: { text } },
    });
  const before = await saved();
  const extra = " We sell tents.";
  const refused = await publish(`Contact [email] or [phone].${extra}`);
  expect(refused).toMatchObject({ result: { isError: true } });
  expect(JSON.stringify(refused)).toContain("context.get");
  expect(await saved()).toBe(before);

  const reply = await request("tools/call", {
    name: "run_read_command",
    arguments: { command: "context.get" },
  });
  const brief = Type.Object({ result: Type.Object({ text: Type.String() }) });
  const read = Type.Object({ result: Type.Object({ structuredContent: brief }) });
  const { text } = Value.Parse(read, reply).result.structuredContent.result;
  expect(text).toBe(before);
  await publish(text + extra);
  expect(await saved()).toBe(text + extra);
});
