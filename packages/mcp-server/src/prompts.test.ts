// Skills as MCP prompts, over real HTTP on a copy of the fixture client, whose own skills include
// promotion-recap for the marketing group only, beside the skills built into Dipper.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureRepo } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { call, closeServers, listen } from "./mcp-harness.ts";
import { answersOf } from "./prompts.ts";

let port: number;

beforeAll(async () => {
  const repoDir = await fixtureRepo();
  const folder = join(repoDir, "skills", "change-brief");
  await mkdir(folder);
  await writeFile(
    join(folder, "SKILL.md"),
    "---\nname: change-brief\ndescription: Explain an unexpected change.\ninputs: [{name: change, prompt: 'What changed?'}]\n---\nRead investigate-a-change with guide.get.\n",
  );
  const config = { repoDir, cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } };
  port = await listen(config);
});

afterAll(closeServers);

/** Sends one JSON-RPC request as the person and returns the reply's body. */
async function rpc(as: string, method: string, params: object, scope = "read"): Promise<unknown> {
  const reply = await call({ port }, `/mcp?as=${as}&scope=${scope}`, method, params);
  return reply.body;
}

const Prompt = Type.Object({
  result: Type.Object({
    messages: Type.Tuple([
      Type.Object({ role: Type.String(), content: Type.Object({ text: Type.String() }) }),
    ]),
  }),
});

const Failed = Type.Object({ error: Type.Object({ code: Type.Number() }) });

/** JSON-RPC's invalid-params error, which the SDK also gives for a prompt it can't find. */
const InvalidParams = Type.Object({
  error: Type.Object({ code: Type.Literal(-32602), message: Type.String() }),
});

const Listed = Type.Object({
  result: Type.Object({ prompts: Type.Array(Type.Object({ name: Type.String() })) }),
});

function namesIn(reply: unknown): string[] {
  return Value.Parse(Listed, reply).result.prompts.map(({ name }) => name);
}

describe("skills as MCP prompts", () => {
  it("lists each skill the person can run as a prompt, with its description", async () => {
    const sam = await rpc("sam@acme.com", "prompts/list", {});
    expect(namesIn(sam)).toEqual([
      "change-brief",
      "promotion-recap",
      "returns-check",
      "weekly-review",
    ]);
    expect(JSON.stringify(sam)).toContain("Recap a finished promotion event");
    const maya = await rpc("maya@acme.com", "prompts/list", {});
    expect(namesIn(maya)).not.toContain("promotion-recap");
    expect(namesIn(maya)).not.toContain("set-up-dipper");
    expect(namesIn(maya)).not.toContain("build-app");
  });

  it("offers brand setup as a prompt and app building only as a guide on a write connection", async () => {
    const maya = await rpc("maya@acme.com", "prompts/list", {}, "write");
    expect(namesIn(maya)).toContain("set-up-dipper");
    expect(namesIn(maya)).not.toContain("build-app");
    expect(namesIn(maya)).not.toContain("build-a-dashboard");
    const read = await rpc(
      "maya@acme.com",
      "tools/call",
      {
        name: "run_read_command",
        arguments: { command: "guide.get", input: { name: "build-a-dashboard" } },
      },
      "write",
    );
    expect(JSON.stringify(read)).toContain("App quality checklist");
    const setup = await rpc("maya@acme.com", "prompts/get", { name: "set-up-dipper" }, "write");
    const [message] = Value.Parse(Prompt, setup).result.messages;
    expect(message.content.text).toContain("Before the interview");
    expect(message.content.text).toMatch(/events and\s+terms in Dipper chat/);
  });

  it("keeps the pipeline and retired Shopify setup out of external prompts", async () => {
    const dev = await rpc("dev@acme.com", "prompts/list", {}, "write");
    expect(namesIn(dev)).not.toContain("build-a-pipeline");
    expect(namesIn(dev)).not.toContain("shopify-sales");
    const prompt = await rpc("dev@acme.com", "prompts/get", { name: "build-a-pipeline" }, "write");
    expect(Value.Check(Failed, prompt)).toBe(true);
    const reply = await rpc(
      "dev@acme.com",
      "tools/call",
      {
        name: "run_read_command",
        arguments: { command: "guide.get", input: { name: "build-a-pipeline" } },
      },
      "write",
    );
    expect(JSON.stringify(reply)).toContain("No guide named build-a-pipeline");
    expect(JSON.stringify(reply)).not.toContain("Connect the tool, or build a connector");
  });

  it("attributes a built-in skill to Dipper, not to the brand", async () => {
    const reply = await rpc("maya@acme.com", "prompts/get", { name: "set-up-dipper" }, "write");
    const [message] = Value.Parse(Prompt, reply).result.messages;
    expect(message.content.text).toContain("Dipper ships this built-in skill");
    expect(message.content.text).not.toContain("brand's admins");
  });

  it("gives a skill's steps as the person's message, labeled with its file", async () => {
    const reply = await rpc("sam@acme.com", "prompts/get", { name: "weekly-review" });
    const [message] = Value.Parse(Prompt, reply).result.messages;
    expect(message.role).toBe("user");
    expect(message.content.text).toContain(
      '<skill name="weekly-review" file="skills/weekly-review/SKILL.md">',
    );
    expect(JSON.stringify(reply)).toContain("Use the brand's weeks");
  });

  it("lets a read-only host consult the investigation guide without a new MCP prompt", async () => {
    const viewer = "sam@acme.com";
    const name = "investigate-a-change";
    expect(namesIn(await rpc(viewer, "prompts/list", {}))).not.toContain(name);
    const reply = await rpc(viewer, "tools/call", {
      name: "run_read_command",
      arguments: { command: "guide.get", input: { name } },
    });
    expect(JSON.stringify(reply)).toContain("stats.compare");
  });

  it("lists a skill's inputs as the prompt's arguments, and puts the answers before its steps", async () => {
    const listed = JSON.stringify(await rpc("sam@acme.com", "prompts/list", {}));
    expect(listed).toContain(
      '"arguments":[{"name":"change","description":"What changed?","required":true}]',
    );
    const reply = await rpc("sam@acme.com", "prompts/get", {
      name: "change-brief",
      arguments: { change: "sales are down in the last week" },
    });
    const [message] = Value.Parse(Prompt, reply).result.messages;
    expect(message.content.text).toContain("investigate-a-change");
    expect(message.content.text).toContain(
      "What changed?\nsales are down in the last week\n\n<skill ",
    );
  });

  it("doesn't give a skill to someone its access leaves out", async () => {
    const reply = await rpc("maya@acme.com", "prompts/get", { name: "promotion-recap" });
    expect(Value.Check(Failed, reply)).toBe(true);
    expect(JSON.stringify(reply)).not.toContain("Find the promotion event");
  });

  it.each([
    ["missing", {}],
    ["empty", { change: "" }],
    ["only spaces", { change: "  " }],
  ])("refuses a skill whose required input is %s, naming the input", async (_, args) => {
    const reply = await rpc("sam@acme.com", "prompts/get", {
      name: "change-brief",
      arguments: args,
    });
    expect(Value.Parse(InvalidParams, reply).error.message).toContain("change");
    expect(JSON.stringify(reply)).not.toContain("<skill ");
  });

  it("refuses an answer that isn't text, naming the input", async () => {
    // The SDK's own request check refuses it before the prompt runs, with its own error code.
    const reply = await rpc("sam@acme.com", "prompts/get", {
      name: "change-brief",
      arguments: { change: 42 },
    });
    expect(Value.Check(Failed, reply)).toBe(true);
    expect(JSON.stringify(reply)).toContain("change");
    expect(JSON.stringify(reply)).not.toContain("<skill ");
  });
});

describe("a skill's answers", () => {
  const inputs = [
    { name: "change", prompt: "What changed?", required: true },
    { name: "period", prompt: "Over what period?", required: false },
  ];

  it("may leave out an optional input", () => {
    expect(answersOf(inputs, { change: "sales fell" })).toEqual(["What changed?\nsales fell"]);
  });

  it("refuses an answer that isn't text instead of dropping the others", () => {
    expect(() => answersOf(inputs, { change: "sales fell", period: 7 })).toThrow(/period/u);
  });
});
