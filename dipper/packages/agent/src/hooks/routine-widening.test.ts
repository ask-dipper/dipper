// Changes to who sees something that a routine must ask about each time (concept/routines.md,
// "Never auto-allowable"): a metric, a segment, a dimension or a view shown to more groups, and
// customer details no longer marked as personal.
import {
  authorIn,
  commitAll,
  contextFor,
  memoryStores,
  repoWithModel,
  resetCube,
  resultOf,
  runCommand,
  startFakeCube,
  type Context,
  type StoredRoutine,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const OMAR = "omar@acme.com";
const EMPTY = { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

const MARTS = `models:
  - name: fct_orders
    columns:
      - { name: order_id, data_tests: [unique, not_null] }
      - { name: order_value }
      - { name: discount_code }
      - { name: customer_email }
`;

const LEADS = `models:
  - name: fct_leads
    description: One row per lead.
    columns:
      - { name: lead_id, description: The lead., data_tests: [unique, not_null] }
      - { name: phone, description: Their phone., config: { meta: { pii: true } } }
  - name: fct_lead_notes
    description: One row per lead's note.
    columns:
      - { name: lead_id, description: The lead., data_tests: [unique, not_null] }
`;

let author: Context;

beforeEach(async () => {
  resetCube(cube);
  cube.draftMembers.clear();
  cube.replies.push(...Array.from({ length: 12 }, () => EMPTY));
  const stores = memoryStores((error) => {
    throw error;
  });
  const repoDir = await repoWithModel();
  await writeFile(join(repoDir, "dipper.config.yaml"), "brand: Acme\ntimezone: America/Denver\n");
  await mkdir(join(repoDir, "transform/models"), { recursive: true });
  await writeFile(join(repoDir, "transform/models/marts.yml"), MARTS);
  await writeFile(join(repoDir, "transform/models/leads.yml"), LEADS);
  await writeFile(join(repoDir, "transform/models/fct_leads.sql"), "select 1 as lead_id\n");
  const notes = join(repoDir, "transform/models/fct_lead_notes.sql");
  await writeFile(notes, "select lead_id from {{ ref('fct_leads') }}\n");
  await commitAll(repoDir, "Add settings and marts");
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-widen-"));
  const base = await contextFor({ repoDir, cube: cube.cube, dataDir }, OMAR, { name: "chat" });
  const checks = {
    latest: async () => Promise.resolve(undefined),
    start: async () => Promise.reject(new Error("Nothing asked for a check.")),
  };
  author = {
    ...{ ...base, ...stores, ...authorIn(cube, OMAR, repoDir), surface: { name: "chat" } },
    dbtChecks: { ...checks, rules: checks },
  };
});

/** Runs it as Omar in the web app, as a person does by hand. */
const run = async (command: string, input: object): Promise<unknown> =>
  resultOf(
    await runCommand(command, input, { ...author, surface: { name: "web", via: "session" } }),
  );

const lastResult = (messages: readonly Message[]): string =>
  messages.flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : [])).at(-1) ?? "";

/** Puts the chat in a weekly routine's conversation, with permission for this target or for none. */
async function inRoutine(target?: string): Promise<void> {
  const routine: StoredRoutine = {
    ...{ id: "weekly", owner: OMAR, name: "Weekly tidy", kind: "recurring" },
    ...{ schedule: "0 9 * * 1", runAt: null, prompt: "Tidy the model", skill: null },
    ...{ skillInputs: {}, delivery: "always", conversation: "2", state: "active" },
    grants:
      target === undefined
        ? []
        : [
            {
              ...{ id: "g1", command: "draft.publish", target, label: `Publish ${target}` },
              grantedAt: "2026-11-18T14:00:00.000Z",
            },
          ],
    ...{ pausedReason: null, createdAt: "2026-11-18T14:00:00.000Z" },
    updatedAt: "2026-11-18T14:00:00.000Z",
  };
  const { routines } = memoryStores(() => undefined);
  await routines.create(routine);
  author = {
    ...author,
    routines: { ...routines, list: async () => routines.list({ owner: OMAR }) },
  };
}

const Saved = Type.Object({ version: Type.Integer() });
const versionOf = (result: unknown): number => Value.Parse(Saved, result).version;

/** Has the routine publish the draft. Returns the questions it left open. */
async function publishes(kind: string, name: string, version: number) {
  const input = { kind, name, version };
  const call = () =>
    fauxAssistantMessage(fauxToolCall("run_command", { command: "draft.publish", input }), {
      stopReason: "toolUse",
    });
  const done = fauxAssistantMessage("Done.");
  const { agent } = await testAgent({
    repoDir: author.repoDir,
    apiUrl: cube.cube.apiUrl,
    captureContext: async () => Promise.resolve(author),
    responses: [
      call(),
      ({ messages }) => (lastResult(messages).includes("rules you haven't read") ? call() : done),
      done,
    ],
  });
  const { id } = await agent.create(OMAR, { approval: "manual" });
  await agent.send(OMAR, id, { text: "Tidy the model." });
  await agent.idle(OMAR, id);
  const detail = await agent.get(OMAR, id);
  await agent.close();
  return detail?.questions ?? [];
}

const Model = Type.Object({
  cubes: Type.Tuple([
    Type.Object({
      dimensions: Type.Array(
        Type.Object({ name: Type.String(), meta: Type.Optional(Type.Unknown()) }),
      ),
      access_policy: Type.Array(
        Type.Object({
          group: Type.String(),
          member_level: Type.Object({
            includes: Type.Union([Type.Literal("*"), Type.Array(Type.String())]),
            excludes: Type.Optional(Type.Array(Type.String())),
          }),
        }),
      ),
    }),
  ]),
});

/** The live orders cube. */
async function orders() {
  const text = await readFile(join(author.repoDir, "model/cubes/orders.yml"), "utf8");
  return Value.Parse(Model, parse(text)).cubes[0];
}

/** The groups the live cube shows the member to. */
async function audience(member: string): Promise<string[]> {
  return (await orders()).access_policy
    .filter(
      ({ member_level: { includes, excludes = [] } }) =>
        (includes === "*" || includes.includes(member)) && !excludes.includes(member),
    )
    .map(({ group }) => group);
}

/** Has the fake Cube, which checks no policy of its own, know the member. */
function shown(name: string, kind: "measure" | "segment" | "dimension"): void {
  cube.members.get("everyone")?.push({ name, kind });
  cube.members.get("finance")?.push({ name, kind });
}

const WORDS = { cube: "orders", title: "Big orders", description: "Orders worth over $200." };
const METRIC = {
  ...{ ...WORDS, name: "big", type: "count", filter: "{CUBE}.order_value > 200" },
  ...{ format: "number", better: "higher" },
};
const SEGMENT = { ...WORDS, name: "big_ones", sql: "{CUBE}.order_value > 200" };
const DIMENSION = {
  ...{ cube: "orders", column: "discount_code", name: "discount" },
  ...{ title: "Discount code", type: "string" },
};

it.each([
  ["metric", "measure", METRIC],
  ["segment", "segment", SEGMENT],
  ["dimension", "dimension", DIMENSION],
] as const)(
  "asks each time a routine would publish a %s to more people",
  async (kind, list, body) => {
    const name = `orders.${body.name}`;
    shown(name, list);
    const first = versionOf(await run(`${kind}.draft`, { ...body, groups: ["finance"] }));
    await run("draft.publish", { kind, name, version: first });
    expect(await audience(body.name)).toEqual(["finance"]);

    await inRoutine(`${kind}:${name}`);
    const wider = { ...body, groups: ["everyone"] };
    const version = versionOf(await run(`${kind}.draft`, wider));
    const asked = await publishes(kind, name, version);

    expect({ asked: asked.length, sees: await audience(body.name) }).toEqual({
      asked: 1,
      sees: ["finance"],
    });
  },
);

const VIEW = {
  name: "order_overview",
  title: "Order overview",
  description: "Orders at a glance.",
  groups: ["finance"],
  paths: [{ path: "orders", fields: [{ name: "count" }] }],
};

it("asks each time a routine would publish a view to more people", async () => {
  const count = { name: "orders.count", kind: "measure" as const };
  const seen = { name: "order_overview.count", kind: "measure" as const };
  for (const members of [cube.members, cube.draftMembers]) {
    members.set("finance", [count]);
    members.set("everyone", [count]);
  }
  cube.draftMembers.set("finance", [count, seen]);
  const first = versionOf(await run("cube.view.draft", VIEW));
  await run("draft.publish", { kind: "cube.view", name: VIEW.name, version: first });
  const file = join(author.repoDir, "model/views/order_overview.yml");
  expect(await readFile(file, "utf8")).toContain("group: finance");

  await inRoutine(`cube.view:${VIEW.name}`);
  cube.members.set("finance", [count, seen]);
  cube.draftMembers.set("everyone", [count, seen]);
  const version = versionOf(await run("cube.view.draft", { ...VIEW, groups: ["everyone"] }));
  const asked = await publishes("cube.view", VIEW.name, version);

  const live = await readFile(file, "utf8");
  expect({ asked: asked.length, everyone: live.includes("group: everyone") }).toEqual({
    asked: 1,
    everyone: false,
  });
});

it("asks each time a routine would take the pii flag off a dimension", async () => {
  shown("orders.email", "dimension");
  await inRoutine("dimension:orders.email");
  const email = {
    ...{ cube: "orders", column: "customer_email", name: "email" },
    ...{ title: "Customer email", type: "string", pii: false },
  };
  const version = versionOf(await run("dimension.draft", email));
  const asked = await publishes("dimension", "orders.email", version);

  const live = (await orders()).dimensions.find(({ name }) => name === "email");
  expect({ asked: asked.length, meta: live?.meta }).toEqual({ asked: 1, meta: { pii: true } });
});

it("doesn't offer to allow it always when the draft shows a metric to more people", async () => {
  shown("orders.big", "measure");
  const first = versionOf(await run("metric.draft", { ...METRIC, groups: ["finance"] }));
  await run("draft.publish", { kind: "metric", name: "orders.big", version: first });
  await inRoutine();
  const version = versionOf(await run("metric.draft", { ...METRIC, groups: ["everyone"] }));
  const [set] = await publishes("metric", "orders.big", version);

  const labels = set?.questions[0]?.options.map(({ label }) => label);
  expect(labels).toBeDefined();
  expect(labels).not.toContain("Allow always for this routine");
});

describe("a dbt draft a routine may publish", () => {
  const ALWAYS = "Allow always for this routine";
  const PHONE = "description: Their phone., config: { meta: { pii: true } }";
  const drafted = async (after: string) =>
    versionOf(await run("dbt.edit", { model: "fct_leads", yaml: [{ old: PHONE, new: after }] }));

  it("asks when it takes the pii flag off a column, naming the column", async () => {
    await inRoutine("dbt:fct_leads");
    const version = await drafted("description: Their phone., config: { meta: { pii: false } }");
    const [set, ...others] = await publishes("dbt", "fct_leads", version);

    expect(others).toEqual([]);
    const question = set?.questions[0];
    expect(question?.effect).toContain("Stops marking as personal data: fct_leads.phone.");
    expect(question?.options.map(({ label }) => label)).not.toContain(ALWAYS);
  });

  it("asks when a draft it carries along takes the flag off", async () => {
    await inRoutine("dbt:fct_lead_notes");
    await drafted("description: Their phone., config: { meta: { pii: false } }");
    const yaml = [{ old: "One row per lead's note.", new: "One row for each note." }];
    const version = versionOf(await run("dbt.edit", { model: "fct_lead_notes", yaml }));
    const [set] = await publishes("dbt", "fct_lead_notes", version);
    expect(set?.questions[0]?.effect).toContain("personal data: fct_leads.phone.");
  });

  it("asks nothing when every flag stays", async () => {
    await inRoutine("dbt:fct_leads");
    const version = await drafted(PHONE.replace("Their phone.", "The phone they gave."));
    expect(await publishes("dbt", "fct_leads", version)).toEqual([]);
  });

  it("offers to allow it always when every flag stays", async () => {
    await inRoutine();
    const version = await drafted(PHONE.replace("Their phone.", "The phone they gave."));
    const [set] = await publishes("dbt", "fct_leads", version);
    expect(set?.questions[0]?.options.map(({ label }) => label)).toContain(ALWAYS);
  });

  it("asks when Dipper can't read the draft", async () => {
    await inRoutine("dbt:fct_leads");
    const version = await drafted(PHONE.replace("Their phone.", "The phone they gave."));
    const { dbtChecks: _checks, ...without } = author;
    author = without;
    const [set] = await publishes("dbt", "fct_leads", version);
    expect(set?.questions[0]?.effect).toContain("couldn’t check whether");
  });
});
