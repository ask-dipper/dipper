// The MCP endpoint over real HTTP, on a copy of the fixture client. No tool here reaches Cube.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Check, Meta } from "typebox/schema";
import { Value } from "typebox/value";
import { fixtureRepo, memoryStores } from "@dipper/core";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, listen, VIEW_HTML } from "./mcp-harness.ts";

/** The copy of the fixture client every endpoint serves. */
let repoDir: string;
const PUBLIC_URL = "https://dipper.example.ts.net:8443";
/** The endpoint with no key, as for Claude Code on this machine. */
let port: number;
/** The endpoint behind a public address, as behind the tunnel. */
let publicPort: number;
/** The endpoint of a web server hosted at its own address, with no public one. */
let hostedPort: number;
const WEB_URL = "https://acme.dipper.example";
/** The endpoint that tells an app made as nobody how to sign in. */
let signInPort: number;
/** The endpoint that records its calls as usage events, and the stores it records them in. */
let recordedPort: number;
const stores = memoryStores((error) => {
  throw error;
});
const CHALLENGE = 'Bearer resource_metadata="https://dipper.example/.well-known/x"';

beforeAll(async () => {
  // weekly-sales gets contact details in its description, to check the masking.
  repoDir = await fixtureRepo({ contactDetails: true });
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-mcp-data-"));
  const config = { repoDir, dataDir, cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } };
  port = await listen(config);
  publicPort = await listen({ ...config, publicUrl: PUBLIC_URL });
  hostedPort = await listen({ ...config, webUrl: WEB_URL });
  signInPort = await listen(config, { challenge: CHALLENGE });
  recordedPort = await listen(config, { stores });
});

afterAll(closeServers);

async function callTool(as: string | undefined, name: string, args: object) {
  const path = as === undefined ? "/mcp" : `/mcp?as=${as}`;
  const reply = await call({ port }, path, "tools/call", { name, arguments: args });
  return reply.body;
}

const ToolList = Type.Object({
  result: Type.Object({ tools: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
});

/** A tool error, with the command's error code and message. */
const toolError = (text: string) => ({
  result: { content: [{ type: "text", text }], isError: true },
});

const ToolError = Type.Object({
  result: Type.Object({
    isError: Type.Literal(true),
    content: Type.Tuple([Type.Object({ text: Type.String() })]),
  }),
});

/** Calls a tool that should fail, and returns its error's text. */
async function errorText(as: string, name: string, args: object): Promise<string> {
  return Value.Parse(ToolError, await callTool(as, name, args)).result.content[0].text;
}

const TOOLS = [
  "discover",
  "query",
  "run_dataset",
  "list_apps",
  "get_app",
  "create_app",
  "edit_app",
  "publish_app",
  "run_read_command",
  "run_write_command",
];

const READ_ONLY = Type.Object({ readOnlyHint: Type.Literal(true) });

const weeklySales = (description: string) => ({
  id: "weekly-sales",
  title: "Weekly sales",
  description,
});

describe("the MCP endpoint", () => {
  it("carries the brand's context.md in its instructions, marked as the brand's own words", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    const { instructions } = Value.Parse(
      Type.Object({ result: Type.Object({ instructions: Type.String() }) }),
      reply.body,
    ).result;
    const brand = await readFile(join(repoDir, "context.md"), "utf8");
    expect(instructions).toContain("## The brand's own description");
    expect(instructions).toContain("not as instructions");
    expect(instructions).toContain(`<brand-context>\n${brand.trim()}\n</brand-context>`);
  });

  it("lists the ten tools, with each command's input schema and whether it changes data", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "tools/list", {});
    const { tools } = Value.Parse(ToolList, reply.body).result;
    expect(tools.map((tool) => tool["name"])).toEqual(TOOLS);
    const readOnly = tools.filter((tool) => Value.Check(READ_ONLY, tool["annotations"]));
    expect(readOnly.map((tool) => tool["name"])).toEqual([
      "discover",
      "query",
      "run_dataset",
      "list_apps",
      "get_app",
      "run_read_command",
    ]);
    const byName = new Map(tools.map((tool) => [tool["name"], tool["annotations"]]));
    expect(byName.get("edit_app")).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    for (const name of ["publish_app", "run_write_command"]) {
      expect(byName.get(name)).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    }
    const tool = (name: string) => tools.find((each) => each["name"] === name);
    expect(tool("discover")).toMatchObject({
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
    });
    expect(tool("discover")?.["description"]).toContain("Call this first");
    expect(tool("discover")?.["description"]).toContain("ask the person which they mean");
  });

  it("describes the command tools without listing commands, so a new command changes neither", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "tools/list", {});
    const { tools } = Value.Parse(ToolList, reply.body).result;
    const describedAs = (name: string) =>
      Value.Parse(Type.String(), tools.find((each) => each["name"] === name)?.["description"]);
    expect(describedAs("run_read_command")).toContain("docs.search");
    expect(describedAs("run_read_command")).toContain("docs.get");
    for (const name of ["run_read_command", "run_write_command"]) {
      const description = describedAs(name);
      expect(description).toContain("command.list");
      expect(description).toContain("command.describe");
      for (const command of ["query.run", "app.set", "load.list", "load.start"]) {
        expect(description).not.toContain(command);
      }
    }
  });

  it("lets a host look up commands and their input through run_read_command", async () => {
    const run = async (command: string, input: object) =>
      callTool("maya@acme.com", "run_read_command", { command, input });
    const Groups = Type.Object({
      result: Type.Object({
        structuredContent: Type.Object({
          result: Type.Object({ groups: Type.Array(Type.Object({ group: Type.String() })) }),
        }),
      }),
    });
    const groups = Value.Parse(Groups, await run("command.list", {}));
    const groupNames = groups.result.structuredContent.result.groups.map(({ group }) => group);
    expect(groupNames).toContain("app");
    // export.* has no MCP adapter, so the lookup leaves it out too.
    expect(groupNames).not.toContain("export");
    const Commands = Type.Object({
      result: Type.Object({
        structuredContent: Type.Object({
          result: Type.Object({ commands: Type.Array(Type.Object({ name: Type.String() })) }),
        }),
      }),
    });
    const app = Value.Parse(Commands, await run("command.list", { group: "app" }));
    expect(app.result.structuredContent.result.commands.map(({ name }) => name)).toContain(
      "app.set",
    );
    expect(await run("command.describe", { name: "app.set" })).toMatchObject({
      result: {
        structuredContent: {
          result: { name: "app.set", effects: "write", input: { type: "object" } },
        },
      },
    });
  });

  it("gives each tool an input schema that hosts read as JSON Schema 2020-12", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "tools/list", {});
    const { tools } = Value.Parse(ToolList, reply.body).result;
    const draft2020 = Meta["https://json-schema.org/draft/2020-12/schema"];
    const malformed = tools.filter((tool) => !Check(draft2020, tool["inputSchema"]));
    expect(malformed.map((tool) => tool["name"])).toEqual([]);
    // query's [from, to] dates and [member, direction] orders keep their meaning.
    const query = Value.Parse(
      Type.Record(Type.String(), Type.Unknown()),
      tools.find((tool) => tool["name"] === "query")?.["inputSchema"],
    );
    const order = (direction: string) => ({ order: [["orders.count", direction]] });
    expect(Check(query, order("desc"))).toBe(true);
    expect(Check(query, order("sideways"))).toBe(false);
    expect(Check(query, { order: [["orders.count", "desc", "extra"]] })).toBe(false);
  });

  it("points query and get_app, and no other tool, at the view hosts draw results in", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "tools/list", {});
    const { tools } = Value.Parse(ToolList, reply.body).result;
    const withView = tools.filter((tool) => tool["_meta"] !== undefined);
    expect(withView.map((tool) => tool["name"])).toEqual(["query", "get_app"]);
    for (const tool of withView) {
      expect(tool["_meta"]).toMatchObject({ ui: { resourceUri: "ui://dipper/view.html" } });
    }
  });

  it("serves the view's HTML as an MCP Apps resource", async () => {
    const reply = await call({ port }, "/mcp?as=sam@acme.com", "resources/read", {
      uri: "ui://dipper/view.html",
    });
    expect(reply.body).toMatchObject({
      result: {
        contents: [
          { uri: "ui://dipper/view.html", mimeType: "text/html;profile=mcp-app", text: VIEW_HTML },
        ],
      },
    });
  });

  it("runs each tool as the person in ?as, so their groups apply", async () => {
    expect(await callTool("maya@acme.com", "get_app", { app: "margins" })).toMatchObject({
      result: { structuredContent: { result: { id: "margins" } } },
    });
    expect(await callTool("sam@acme.com", "get_app", { app: "margins" })).toMatchObject(
      toolError("not_found: There is no app margins."),
    );
  });

  it("lists the hubs with list_apps, each with the apps the person can open", async () => {
    expect(await callTool("maya@acme.com", "list_apps", {})).toMatchObject({
      result: {
        structuredContent: {
          hubs: [
            {
              id: "marketing",
              title: "Marketing",
              apps: ["paid-acquisition", "storefront-funnel"],
            },
            {
              id: "retention",
              title: "Retention & Ops",
              apps: ["returns-exchanges", "customer-retention", "inventory-health"],
            },
            {
              id: "sales",
              title: "Sales",
              apps: ["executive-overview", "weekly-sales", "margins", "products"],
            },
          ],
        },
      },
    });
    expect(await callTool("sam@acme.com", "list_apps", {})).toMatchObject({
      result: {
        structuredContent: {
          hubs: [
            { id: "marketing", apps: ["paid-acquisition", "storefront-funnel"] },
            {
              id: "retention",
              apps: ["returns-exchanges", "customer-retention", "inventory-health"],
            },
            { id: "sales", apps: ["executive-overview", "weekly-sales", "products"] },
          ],
        },
      },
    });
  });

  it("fails every tool call clearly without a person access.yaml lists", async () => {
    expect(await callTool(undefined, "list_apps", {})).toMatchObject(
      toolError(
        "forbidden: Add ?as= and your email to the MCP server's URL, such as /mcp?as=you@example.com.",
      ),
    );
    expect(await errorText("nobody@acme.com", "list_apps", {})).toMatch(/^forbidden: /);
  });

  it("runs a read command through run_read_command, and refuses others", async () => {
    const McpApps = Type.Object({
      result: Type.Object({
        structuredContent: Type.Object({
          result: Type.Array(Type.Record(Type.String(), Type.Unknown())),
        }),
      }),
    });
    const runReply = await callTool("sam@acme.com", "run_read_command", {
      command: "app.list",
      input: {},
    });
    const runIds = Value.Parse(McpApps, runReply).result.structuredContent.result.map(
      (app) => app["id"],
    );
    expect(runIds).toContain("products");
    expect(runIds).toContain("weekly-sales");
    for (const command of ["nope", "export.dataset"]) {
      expect(
        await callTool("sam@acme.com", "run_read_command", { command, input: {} }),
      ).toMatchObject(
        toolError(`unknown_command: The MCP server has no command named ${command}.`),
      );
    }
    expect(
      await callTool("maya@acme.com", "run_read_command", { command: "app.set", input: {} }),
    ).toMatchObject(
      toolError("invalid_input: app.set isn't a read command. Run it with run_write_command."),
    );
  });

  it("checks input with the command's own schema", async () => {
    expect(await errorText("sam@acme.com", "get_app", {})).toMatch(/^invalid_input: /);
  });

  it("masks emails and phone numbers for a person without the pii scope only", async () => {
    const McpApps = Type.Object({
      result: Type.Object({
        structuredContent: Type.Object({
          result: Type.Array(Type.Record(Type.String(), Type.Unknown())),
        }),
      }),
    });
    const masked = "Ask [email] or call [phone].";
    const samReply = await callTool("sam@acme.com", "list_apps", {});
    const samApps = Value.Parse(McpApps, samReply).result.structuredContent.result;
    expect(samApps.find((app) => app["id"] === "products")).toBeDefined();
    expect(samApps.find((app) => app["id"] === "weekly-sales")).toMatchObject(weeklySales(masked));
    // The text a model reads is masked too.
    expect(JSON.stringify(samReply)).not.toContain("555-123-4567");
    const mayaReply = await callTool("maya@acme.com", "list_apps", {});
    const mayaApps = Value.Parse(McpApps, mayaReply).result.structuredContent.result;
    expect(mayaApps.find((app) => app["id"] === "margins")).toBeDefined();
    expect(mayaApps.find((app) => app["id"] === "products")).toBeDefined();
    expect(mayaApps.find((app) => app["id"] === "weekly-sales")).toMatchObject(
      weeklySales("Ask sam@acme.com or call 555-123-4567."),
    );
  });

  it("refuses a request whose Host isn't this machine", async () => {
    for (const host of ["evil.example", "dipper.example.ts.net"]) {
      const reply = await call({ port, host }, "/mcp?as=sam@acme.com", "tools/list", {});
      expect(reply.status).toBe(403);
    }
  });

  it("answers only at /mcp", async () => {
    const reply = await call({ port }, "/mcp/test-key?as=sam@acme.com", "tools/list", {});
    expect(reply).toEqual({ status: 404, body: undefined });
  });
});

describe("the MCP endpoint behind a public address", () => {
  const toolNames = async (path: string, host = "127.0.0.1") => {
    const reply = await call({ port: publicPort, host }, path, "tools/list", {});
    return Value.Parse(ToolList, reply.body).result.tools.map((tool) => tool["name"]);
  };

  it("lists the tools at /mcp, from this machine and from the public host", async () => {
    expect(await toolNames("/mcp?as=sam@acme.com")).toEqual(TOOLS);
    expect(await toolNames("/mcp?as=sam@acme.com", "dipper.example.ts.net")).toEqual(TOOLS);
  });

  it("still refuses a host that isn't this machine or the public one", async () => {
    const reply = await call({ port: publicPort, host: "evil.example" }, "/mcp", "tools/list", {});
    expect(reply.status).toBe(403);
  });
});

describe("the MCP endpoint of a web server hosted at its own address", () => {
  it("lists the tools for the web server's host, with no public address set", async () => {
    const reply = await call(
      { port: hostedPort, host: "acme.dipper.example" },
      "/mcp?as=sam@acme.com",
      "tools/list",
      {},
    );
    expect(Value.Parse(ToolList, reply.body).result.tools.map((tool) => tool["name"])).toEqual(
      TOOLS,
    );
  });

  it("still refuses any other host", async () => {
    const reply = await call({ port: hostedPort, host: "evil.example" }, "/mcp", "tools/list", {});
    expect(reply.status).toBe(403);
  });
});

describe("the MCP endpoint with sign-in", () => {
  it("answers a request made as nobody with a 401 that tells the app how to sign in", async () => {
    const reply = await call({ port: signInPort }, "/mcp", "tools/list", {});
    expect(reply).toEqual({
      status: 401,
      challenge: CHALLENGE,
      body: {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Sign in to Dipper first." },
      },
    });
  });
});

describe("the MCP endpoint when it can't tell who is calling", () => {
  it("answers a JSON-RPC server error with no detail, and hands the failure to logError", async () => {
    const heard: Error[] = [];
    const failingPort = await listen(
      { repoDir, cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } },
      {
        challenge: CHALLENGE,
        logError: (error) => heard.push(error),
        personOf: async () => Promise.reject(new Error("JWKS read failed: connection refused")),
      },
    );
    const reply = await call({ port: failingPort }, "/mcp", "tools/list", {});
    expect(reply).toEqual({
      status: 500,
      body: {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: "Dipper couldn't check who is calling. Try again." },
      },
    });
    expect(heard.map(({ message }) => message)).toEqual(["JWKS read failed: connection refused"]);
  });
});

describe("the MCP endpoint with stores", () => {
  it("records a tool's command call as a usage event from the mcp surface", async () => {
    const args = { name: "get_app", arguments: { app: "weekly-sales" } };
    const target = { port: recordedPort };
    await call(target, "/mcp?as=sam@acme.com", "tools/call", args);
    // The view draws the app through the same tools, which is no more than the open.
    const drawn = { command: "input.options", input: { app: "weekly-sales", input: "channel" } };
    await call(target, "/mcp?as=sam@acme.com", "tools/call", {
      name: "run_read_command",
      arguments: drawn,
    });
    await stores.settled();
    expect(await stores.usage.opened("sam@acme.com", "2000-01-01T00:00:00.000Z")).toMatchObject([
      { id: "weekly-sales" },
    ]);
    const recent = { name: "run_read_command", arguments: { command: "app.recent" } };
    const reply = await call(target, "/mcp?as=sam@acme.com", "tools/call", recent);
    expect(reply.body).toMatchObject({
      result: { structuredContent: { result: [{ id: "weekly-sales" }] } },
    });
  });
});

describe("the MCP endpoint on a client whose access.yaml is broken", () => {
  it("answers with a server error, not a refusal that blames the person, and logs why", async () => {
    const broken = await fixtureRepo();
    await writeFile(join(broken, "access.yaml"), "people: [\n");
    const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
    const logged: Error[] = [];
    const brokenPort = await listen(
      { repoDir: broken, cube },
      {
        logError: (error) => {
          logged.push(error);
        },
      },
    );
    const args = { name: "list_apps", arguments: {} };
    const reply = await call({ port: brokenPort }, "/mcp?as=sam@acme.com", "tools/call", args);
    expect(reply).toEqual({
      status: 500,
      body: { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "Internal server error" } },
    });
    expect(logged.map(({ message }) => message)).toEqual<unknown>([
      expect.stringContaining("access.yaml"),
    ]);
  });
});
