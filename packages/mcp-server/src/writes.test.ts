// The MCP tools that change things: an app made and edited in a draft and published, and any
// write command by name. A caller who only reads changes nothing, and a personal token that only
// reads doesn't see them.
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo, startFakeCube } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, listen } from "./mcp-harness.ts";

const PUBLIC_URL = "https://dipper.example.ts.net";
const NO_CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
/** The endpoint behind a public address, with no Cube to reach. */
let port = 0;
let repoDir = "";
/** The endpoint with no public address or web server address, so pages have no full URL. */
let noPagesPort = 0;
/** The endpoint on a fake Cube, so a publish gets past its check against the model. */
let cubePort = 0;
let cubeRepoDir = "";
let cube: Awaited<ReturnType<typeof startFakeCube>> | undefined;

async function dataDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "dipper-mcp-data-"));
}

beforeAll(async () => {
  repoDir = await fixtureRepo();
  port = await listen({ repoDir, dataDir: await dataDir(), publicUrl: PUBLIC_URL, cube: NO_CUBE });
  noPagesPort = await listen({
    repoDir: await fixtureRepo(),
    dataDir: await dataDir(),
    cube: NO_CUBE,
  });
  cube = await startFakeCube();
  cubeRepoDir = await fixtureRepo();
  cubePort = await listen({ repoDir: cubeRepoDir, dataDir: await dataDir(), cube: cube.cube });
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
  const reply = await call({ port: at }, path, "tools/call", { name, arguments: args });
  return reply.body;
}

const MAYA = "/mcp?as=maya@acme.com";
const READS_ONLY = "/mcp?as=maya@acme.com&scope=read";
/** A personal API token that only reads, as Claude Code sends. */
const READ_TOKEN = "/mcp?as=maya@acme.com&scope=read&via=token";
const WRITE_TOKEN = "/mcp?as=maya@acme.com&scope=write&via=token";

const READ_TOOLS = ["discover", "query", "get_app", "run_read_command"];
const ALL_TOOLS = ["discover", "query", "get_app", "run_read_command", "run_write_command"];

/** Runs one write command by name as Maya. */
const write = async (command: string, input: object, at?: number) =>
  callTool(MAYA, "run_write_command", { command, input }, at);

const ToolNames = Type.Object({
  result: Type.Object({ tools: Type.Array(Type.Object({ name: Type.String() })) }),
});

/** The names of the tools the caller sees. */
async function toolNames(path: string): Promise<string[]> {
  const reply = await call({ port }, path, "tools/list", {});
  return Value.Parse(ToolNames, reply.body).result.tools.map(({ name }) => name);
}

const result = (value: object) => ({ result: { structuredContent: { result: value } } });
const toolError = (text: string) => ({
  result: { isError: true, content: [{ type: "text", text }] },
});

const ROW = {
  op: "component.add",
  component: { id: "note", type: "markdown", text: "Ideas to try." },
};

describe("which tools a caller sees", () => {
  it("shows a personal token that only reads the read tools alone", async () => {
    expect(await toolNames(READ_TOKEN)).toEqual(READ_TOOLS);
  });

  it("shows an app that only reads every tool, since a host may keep the list it first saw", async () => {
    expect(await toolNames(READS_ONLY)).toEqual(ALL_TOOLS);
  });

  it("shows a caller who may write every tool", async () => {
    expect(await toolNames(MAYA)).toEqual(ALL_TOOLS);
    expect(await toolNames(WRITE_TOKEN)).toEqual(ALL_TOOLS);
  });
});

describe("permission-aware command discovery", () => {
  it("hides writes only in the catalog of a read-only connection", async () => {
    const list = { command: "command.list", input: { group: "app" } };
    const details = { command: "command.describe", input: { name: "app.set" } };
    const reads = await callTool(READS_ONLY, "run_read_command", list);
    const writes = await callTool(MAYA, "run_read_command", list);
    expect(reads).toHaveProperty("result.structuredContent.result.commands");
    expect(JSON.stringify(reads)).toContain('"name":"app.list"');
    expect(JSON.stringify(reads)).not.toContain('"name":"app.set"');
    expect(JSON.stringify(writes)).toContain('"name":"app.set"');
    expect(await callTool(READS_ONLY, "run_read_command", details)).toMatchObject(
      toolError("not_found: There is no command named app.set that you can run."),
    );
    expect(await toolNames(READS_ONLY)).toEqual(ALL_TOOLS);
  });

  it("offers developer commands to a developer with the developer profile and downgrades non-developers", async () => {
    const groups = { command: "command.list", input: {} };
    const devGroups = JSON.stringify(
      await callTool("/mcp?as=dev@acme.com&profile=developer", "run_read_command", groups),
    );
    expect(devGroups).toContain('"group":"warehouse"');
    expect(devGroups).toContain('"group":"lineage"');
    expect(devGroups).toContain('"group":"routine"');

    const samGroups = JSON.stringify(
      await callTool("/mcp?as=sam@acme.com&profile=developer", "run_read_command", groups),
    );
    expect(samGroups).not.toContain('"group":"warehouse"');
    expect(samGroups).not.toContain('"group":"lineage"');
    expect(samGroups).not.toContain('"group":"routine"');

    expect(
      await callTool("/mcp?as=sam@acme.com&profile=developer", "run_read_command", {
        command: "routine.list",
        input: {},
      }),
    ).toMatchObject(
      toolError("unknown_command: The MCP server has no command named routine.list."),
    );
  });

  it("includes a live capability-filtered compact command index in instructions and documents batch lookups", async () => {
    const initReply = await call({ port }, "/mcp?as=dev@acme.com&profile=developer", "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    });
    const initText = JSON.stringify(initReply.body);
    expect(initText).toContain("## Available commands");
    expect(initText).toContain("mart.get(name)");
    expect(initText).toContain("warehouse.query(sql)");
    expect(initText).not.toContain("stats.trend");
    expect(initText).not.toContain("dbt.draft");
    expect(initText).not.toContain("load.list");

    const listed = await call({ port }, "/mcp?as=dev@acme.com&profile=developer", "tools/list", {});
    const toolsText = JSON.stringify(listed.body);
    expect(toolsText).toContain("includeInput");
    expect(toolsText).toContain("names");
  });
});

describe("the MCP tools that change things", () => {
  it("creates an app in a draft, edits it with a link to the draft, and publishes it", async () => {
    expect(await write("app.create", { app: "ideas", title: "Ideas" })).toMatchObject(
      result({ id: "ideas", version: 1, published: false, url: `${PUBLIC_URL}/apps/ideas` }),
    );
    expect(await write("app.edit", { app: "ideas", version: 1, ops: [ROW] })).toMatchObject(
      result({
        id: "ideas",
        version: 2,
        path: "/apps/ideas",
        url: `${PUBLIC_URL}/apps/ideas`,
        changed: ["note"],
      }),
    );
    const published = await write("app.publish", { app: "ideas" });
    // No Cube listens here, so the publish gets as far as checking the app against Cube.
    expect(published).toMatchObject(toolError("upstream: Can't reach Cube at http://127.0.0.1:1."));
  });

  it("runs a write command by name, and leaves read commands to the read tool", async () => {
    const rename = { command: "app.set", input: { app: "margins", title: "Margin" } };
    expect(await callTool(MAYA, "run_write_command", rename)).toMatchObject(
      result({ id: "margins", title: "Margin" }),
    );
    expect(await readFile(join(repoDir, "apps", "margins", "app.yaml"), "utf8")).toContain(
      "title: Margin\n",
    );
    expect(
      await callTool(MAYA, "run_write_command", { command: "app.list", input: {} }),
    ).toMatchObject(
      toolError("invalid_input: app.list isn't a write command. Run it with run_read_command."),
    );
  });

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

  it("changes nothing for a caller who only reads", async () => {
    const reads = toolError(
      "forbidden: This connection to Dipper only reads. Connect with an app allowed to make changes, or make the change in Dipper.",
    );
    expect(
      await callTool(READS_ONLY, "run_write_command", {
        command: "app.create",
        input: { app: "other", title: "Other" },
      }),
    ).toMatchObject(reads);
    expect(
      await callTool(READS_ONLY, "run_write_command", {
        command: "app.set",
        input: { app: "margins", title: "No" },
      }),
    ).toMatchObject(reads);
    expect(
      await callTool(READS_ONLY, "run_read_command", {
        command: "app.get",
        input: { app: "weekly-sales" },
      }),
    ).toMatchObject(result({ id: "weekly-sales", title: "Weekly sales" }));
  });

  it("links a new and an edited draft by its path alone when Dipper has no address for its pages", async () => {
    expect(await write("app.create", { app: "notes", title: "Notes" }, noPagesPort)).toMatchObject(
      result({ id: "notes", version: 1, path: "/apps/notes" }),
    );
    const edited = await write("app.edit", { app: "notes", version: 1, ops: [ROW] }, noPagesPort);
    expect(edited).toMatchObject(result({ id: "notes", version: 2, path: "/apps/notes" }));
    expect(edited).not.toHaveProperty("result.structuredContent.result.url");
  });

  it("publishes a draft that passes the check against Cube", async () => {
    await write("app.create", { app: "ideas", title: "Ideas" }, cubePort);
    await write("app.edit", { app: "ideas", version: 1, ops: [ROW] }, cubePort);
    const published = await write("app.publish", { app: "ideas" }, cubePort);
    expect(published).toMatchObject(result({ app: { id: "ideas", title: "Ideas" } }));
    // Published, so no draft is left.
    expect(published).not.toHaveProperty("result.structuredContent.result.app.draft");
    expect(await readFile(join(cubeRepoDir, "apps", "ideas", "app.yaml"), "utf8")).toContain(
      "Ideas to try.",
    );
  });
});
