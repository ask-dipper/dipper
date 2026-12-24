// Publishing a change that shows a metric to more groups is asked about each time, whatever the
// approval mode or the routine's standing permissions say (concept/commands.md).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { contextFor, fixtureRepo, memoryStores, runCommand, startFakeCube } from "@dipper/core";
import type { JsonObject } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { testAgent } from "../test/fixtures.ts";

const DEV = "dev@acme.com";
const NAME = "orders.average_order_value";
const CHANGE = {
  cube: "orders",
  name: "average_order_value",
  title: "Average order value",
  description: "Order value divided by orders, before returns.",
  type: "number",
  sql: "{order_value} / NULLIF({count}, 0)",
  format: "currency",
  better: "higher",
};

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const Version = Type.Object({ version: Type.Integer() });
const Conversation = Type.Object({ id: Type.String(), conversation: Type.String() });

/** Acme, where only finance sees the average order value, with a draft that changes it. */
async function drafted(groups?: string[]) {
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "model/cubes/orders.yml");
  const text = await readFile(file, "utf8");
  const everyone = '      - group: everyone\n        member_level: { includes: "*"';
  await writeFile(
    file,
    text.replace(
      `${everyone} }\n`,
      `${everyone}, excludes: [average_order_value] }\n      - group: finance\n        member_level: { includes: "*" }\n`,
    ),
  );
  const stores = memoryStores((error) => {
    throw error;
  });
  const config = { repoDir, cube: cube.cube, dataDir: join(repoDir, ".data") };
  const as = async () => contextFor(config, DEV, { name: "chat" }, { stores });
  const run = async (name: string, input: object) => {
    const answer = await runCommand(name, input, await as());
    if (!answer.ok) {
      throw new Error(answer.error.message);
    }
    return answer.result;
  };
  const change = { ...CHANGE, ...(groups === undefined ? {} : { groups }) };
  const { version } = Value.Parse(Version, await run("metric.draft", change));
  return { repoDir, stores, as, run, publish: { kind: "metric", name: NAME, version } };
}

type Drafted = Awaited<ReturnType<typeof drafted>>;

/** The agent, which runs the publish. Its first call only reads the commands' rules. */
async function agentThatPublishes({ repoDir, stores, as }: Drafted, input: JsonObject) {
  const call = () =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: "draft.publish", input }), {
      stopReason: "toolUse",
    });
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: as,
    routines: stores.routines,
    responses: [call(), call(), fauxAssistantMessage("Done.")],
  });
  return agent;
}

/** How many questions wait for the person, once the agent publishes in Approve all. */
async function askedInApproveAll(draft: Drafted, input: JsonObject) {
  const agent = await agentThatPublishes(draft, input);
  try {
    const { id } = await agent.create(DEV, { approval: "all" });
    await agent.send(DEV, id, { text: "Publish it." });
    await agent.idle(DEV, id);
    return (await agent.get(DEV, id))?.questions.length;
  } finally {
    await agent.close();
  }
}

it.each([
  ["one draft", (publish: JsonObject) => publish],
  ["drafts together", (publish: JsonObject) => ({ drafts: [publish] })],
])("asks in Approve all before %s shows a metric to more groups", async (_how, inputOf) => {
  const wider = await drafted(["everyone"]);
  expect(await askedInApproveAll(wider, inputOf(wider.publish))).toBe(1);
  const same = await drafted();
  expect(await askedInApproveAll(same, inputOf(same.publish))).toBe(0);
});

it.each([
  ["asks", ["everyone"], 1],
  ["doesn't ask", undefined, 0],
])("%s in a routine allowed to publish the metric, for groups %p", async (_does, groups, asked) => {
  const draft = await drafted(groups);
  const agent = await agentThatPublishes(draft, draft.publish);
  try {
    const context = { ...(await draft.as()), routineRunner: agent.routineRunner };
    const created = await runCommand(
      "routine.create",
      { name: "Metrics", prompt: "Publish the metric", schedule: "0 9 * * 1" },
      { ...context, conversations: agent },
    );
    const { id, conversation } = Value.Parse(Conversation, created.ok ? created.result : created);
    const at = "2026-11-18T14:00:00.000Z";
    const grant = { command: "draft.publish", target: `metric:${NAME}`, label: "Publish it" };
    await draft.stores.routines.setGrants(id, [{ ...grant, id: "g-1", grantedAt: at }], [], at);
    expect(await runCommand("routine.run", { id }, context)).toMatchObject({ ok: true });
    await agent.idle(DEV, conversation);
    const questions = (await agent.get(DEV, conversation))?.questions ?? [];
    expect(questions).toHaveLength(asked);
    expect(JSON.stringify(questions)).not.toContain("Allow always for this routine");
  } finally {
    await agent.close();
  }
});
