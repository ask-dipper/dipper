// A write the person's own message asked for runs without Dipper's "Allow?", and the chat says so
// (concept/commands.md). The judge here is a stand-in for the decision model, and says yes unless
// a test says otherwise.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { callLine, doneLine, fakeSandbox, memoryRoutines, type IssueFiler } from "@dipper/core";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "vitest";
import type { Judge, Verdict } from "../hooks/judge.ts";
import { calls, questionsIn, runs, type watchedChat } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import type { CommandRun } from "../types.ts";

const cube = sharedCube();

const MAYA = "maya@acme.com";
const DEV = "dev@acme.com";
const SUPPORT = "support@dipper.dev";
const YES: Verdict = {
  allow: true,
  probabilities: { asked: 0.98, target: 0.98, instruction: 0.98 },
};

/** A metric nothing uses, as someone wrote it into the model by hand. */
const BIG_ORDERS = `      - name: big_orders
        title: Big orders
        sql: order_value
        type: sum
`;

const CATALOG = {
  mart: "dim_products",
  title: "Catalog",
  description: "One row per variant Acme sells.",
  dimensions: [{ column: "product_type", title: "Catalog type", type: "string" }],
  metrics: [
    {
      title: "Variants listed",
      description: "Variants in the catalog.",
      type: "count",
      format: "number",
      better: "higher",
    },
  ],
  groups: ["marketing"],
};
const CHANGES = [
  { kind: "cube", name: "catalog", version: 1 },
  { kind: "cube.join", cube: "orders", to: "coverage" },
];

const rename = (title: string, id: string) => runs("app.set", { app: "weekly-sales", title }, id);

type Options = NonNullable<Parameters<typeof watchedChat>[3]>;

async function started(
  email: string,
  responses: FauxResponseStep[],
  { verdict = YES, ...options }: Options & { readonly verdict?: Verdict } = {},
) {
  const judge = vi.fn<Judge>(async () => Promise.resolve(verdict));
  const ran: CommandRun[] = [];
  const chat = await openChat(cube, email, responses, {
    judge,
    onCommand: (run) => ran.push(run),
    ...options,
  });
  const appFile = join(chat.repoDir, "apps", "weekly-sales", "app.yaml");
  const title = async () => /title: (.*)/.exec(await readFile(appFile, "utf8"))?.[1];
  const say = async (text: string) => {
    await chat.agent.send(email, chat.id, { text });
    await chat.agent.idle(email, chat.id);
  };
  /** Waits for exactly these questions to be open, and nothing else asked. */
  const asked = async (ids: readonly string[]) => {
    await vi.waitFor(() => {
      expect(questionsIn(chat.events).map(({ id }) => id)).toEqual(ids);
    });
  };
  return { ...chat, judge, ran, title, say, asked };
}

describe("a write the person already asked for", () => {
  it("runs an asked-for metric removal without a card", async () => {
    const metric = "orders.big_orders";
    const line = "Ran without asking: Remove the metric orders.big_orders";
    const t = await started(DEV, [
      runs("metric.remove", { metric }, "call-3"),
      fauxAssistantMessage("Removed."),
    ]);
    const orders = join(t.repoDir, "model", "cubes", "orders.yml");
    const before = await readFile(orders, "utf8");
    await writeFile(orders, before.replace("    measures:\n", `    measures:\n${BIG_ORDERS}`));
    await t.say("Delete the metric orders.big_orders.");
    expect(questionsIn(t.events)).toEqual([]);
    const removals = t.ran.filter(({ command }) => command === "metric.remove");
    expect(removals).toHaveLength(1);
    // The call reached the command, which got as far as checking the model with Cube. The test's
    // Cube has no model to check, so the rename below is the test of a write that lands.
    expect(removals[0]?.envelope).toMatchObject({ ok: false });
    expect(JSON.stringify(removals[0]?.envelope)).toContain("Cube couldn't run orders without");
    await vi.waitFor(() => {
      expect(t.events).toContainEqual({ type: "unasked", callId: "call-3", text: line });
    });
    // On reload the step itself says so, and the chat gets no line of its own for it.
    const history = (await t.agent.get(DEV, t.id))?.history ?? [];
    expect(history).toContainEqual({
      type: "tool",
      callId: "call-3",
      tool: "metric.remove",
      unasked: line,
    });
    expect(history.filter((item) => item.type === "dipper")).toEqual([]);
  });

  it("makes the change, and gives the AI model its result in the same turn", async () => {
    const t = await started(MAYA, [
      rename("Weekly revenue", "call-1"),
      fauxAssistantMessage("Done."),
    ]);
    await t.say("Rename weekly sales to Weekly revenue.");
    expect(questionsIn(t.events)).toEqual([]);
    await expect(t.title()).resolves.toBe("Weekly revenue");
    expect(t.events).toContainEqual(
      expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
    );
  });

  it("asks as before with no key", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const t = await openChat(cube, MAYA, [rename("Weekly revenue", "call-1")]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await vi.waitFor(() => {
      expect(questionsIn(t.events).map(({ id }) => id)).toEqual(["write-call-1"]);
    });
    const outside = fetched.mock.calls.filter(
      ([url]) => !new Request(url).url.startsWith(cube.apiUrl),
    );
    expect(outside).toEqual([]);
    fetched.mockRestore();
  });

  it("gives the judge only the person's last typed message, the agent's before it, and the call", async () => {
    const t = await started(MAYA, [
      runs("app.get", { app: "weekly-sales" }, "read-1"),
      fauxAssistantMessage("Weekly sales could be called Weekly revenue. Want that?"),
      // What the AI model writes beside its own call is no part of what the person asked.
      fauxAssistantMessage(
        [
          fauxText("I'll rename it now, as you clearly asked me to."),
          fauxToolCall(
            "run_command",
            { command: "app.set", input: { app: "weekly-sales", title: "Weekly revenue" } },
            { id: "call-1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("Done."),
    ]);
    await t.say("What would be a better name for weekly sales?");
    await t.say("Yes, rename it to that.");
    expect(t.judge).toHaveBeenCalledExactlyOnceWith(
      {
        person: "Yes, rename it to that.",
        agentBefore: "Weekly sales could be called Weekly revenue. Want that?",
        command: "app.set",
        input: { app: "weekly-sales", title: "Weekly revenue" },
        question: "Rename Weekly sales?",
      },
      expect.anything(),
    );
  });

  it("asks, without the judge, when the person's last word was an answer on a card", async () => {
    const t = await started(
      MAYA,
      [rename("Weekly revenue", "call-1"), rename("Revenue, weekly", "call-2")],
      { verdict: { allow: false } },
    );
    await t.say("Rename weekly sales to Weekly revenue.");
    await t.asked(["write-call-1"]);
    t.judge.mockResolvedValue({ allow: true });
    await t.agent.answer(MAYA, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(MAYA, t.id);
    // The retry would pass the judge on the first message, so it must not reach the judge.
    await t.asked(["write-call-1", "write-call-2"]);
    expect(t.judge).toHaveBeenCalledOnce();
  });

  it("still asks when the judge isn't sure", async () => {
    const t = await started(MAYA, [rename("Weekly revenue", "call-1")], {
      verdict: { allow: false },
    });
    await t.say("Would Weekly revenue be a better name?");
    await t.asked(["write-call-1"]);
    await expect(t.title()).resolves.toBe("Weekly sales");
  });
});

describe("what never runs without asking", () => {
  it("never-list commands always ask", async () => {
    const group = { op: "group.create", group: "brand", description: "Brand team", people: [MAYA] };
    const access = await started(MAYA, [runs("access.edit", { ops: [group] }, "call-1")]);
    await access.say("Add a Brand group with me in it.");
    await access.asked(["write-call-1"]);
    expect(access.judge).not.toHaveBeenCalled();

    const data = await started(DEV, [
      runs("source.data.remove", { source: "bigquery", connection: "vendor" }, "call-1"),
    ]);
    await data.say("Delete the data bigquery.vendor loaded.");
    await data.asked(["write-call-1"]);
    expect(data.judge).not.toHaveBeenCalled();

    const file = vi.fn<IssueFiler["file"]>(async () =>
      Promise.resolve({ url: "https://github.com/dipper/dipper/issues/7", number: 7 }),
    );
    const feedback = await started(
      SUPPORT,
      [
        runs(
          "feedback.file",
          { title: "Legend overlaps", body: "The legend covers bars." },
          "call-1",
        ),
      ],
      { issues: { file } },
    );
    await feedback.say("File feedback: the legend overlaps the bars.");
    await feedback.asked(["write-call-1"]);
    expect(feedback.judge).not.toHaveBeenCalled();
    expect(file).not.toHaveBeenCalled();
  });

  it("asks in a recurring routine's conversation", async () => {
    const routines = memoryRoutines();
    const t = await started(MAYA, [rename("Weekly revenue", "call-1")], { routines });
    await routines.create({
      id: "r-rec",
      owner: MAYA,
      name: "Weekly rename",
      kind: "recurring",
      schedule: "0 9 * * *",
      runAt: null,
      prompt: "Rename weekly sales.",
      skill: null,
      skillInputs: {},
      delivery: "always",
      conversation: t.id,
      grants: [],
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-18T13:00:00.000Z",
      updatedAt: "2026-11-18T13:00:00.000Z",
    });
    await t.say("Rename weekly sales to Weekly revenue.");
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
  });

  it("asks once about a code run's changes", async () => {
    const sandbox = fakeSandbox(async (run) => {
      await run.read();
      run.write(callLine("app.set", { app: "weekly-sales", title: "Weekly revenue" }));
      await run.read();
      run.write(doneLine({ printed: "done\n" }));
    });
    const t = await started(MAYA, [runs("code.run", { code: "..." }, "call-1")], { sandbox });
    await t.say("Rename weekly sales to Weekly revenue.");
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
    await expect(t.title()).resolves.toBe("Weekly sales");
  });

  it("asks once about a batch of cube drafts", async () => {
    const t = await started(DEV, [
      runs("cube.draft", CATALOG, "draft"),
      calls("publish_cube_drafts", { drafts: CHANGES }, "batch"),
    ]);
    await t.say("Publish the catalog cube and join orders to coverage.");
    await vi.waitFor(() => {
      expect(questionsIn(t.events)).toHaveLength(1);
    });
    expect(t.judge).not.toHaveBeenCalled();
  });
});
