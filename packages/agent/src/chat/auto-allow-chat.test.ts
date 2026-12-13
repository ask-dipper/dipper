// A write the person's own message asked for runs without Dipper's "Allow?", and the chat says so
// (concept/commands.md). The judge here is a stand-in for the decision model, and says yes unless
// a test says otherwise.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  callLine,
  doneLine,
  fakeSandbox,
  memoryRoutines,
  type Context,
  type FollowedNow,
  type IssueFiler,
  type Routine,
} from "@dipper/core";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Judge, Verdict } from "../hooks/judge.ts";
import { calls, questionsIn, routineTurn, runs, type watchedChat } from "../test/fixtures.ts";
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

/** A cube nothing uses, as someone wrote it into the model by hand. */
const SPARE = `cubes:
  - name: spare
    title: Spare
    sql_table: lake.marts.dim_products
    measures:
      - name: count
        title: Spare rows
        type: count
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

/** A one-off routine of Maya's, due now, in the conversation given. */
const oneOff = (conversation: string, prompt: string): Routine => ({
  id: "r-once",
  owner: MAYA,
  name: "Morning follow-up",
  kind: "one_off",
  schedule: null,
  runAt: "2026-11-19T14:00:00.000Z",
  prompt,
  skill: null,
  skillInputs: {},
  delivery: "always",
  conversation,
  grants: [],
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T14:00:00.000Z",
  updatedAt: "2026-11-18T14:00:00.000Z",
  lastRun: null,
  spendUsd: 0,
});

const GOING: FollowedNow = { ended: false };
const LOADED: FollowedNow = {
  ended: true,
  line: "Run of shop orders succeeded.",
  report: {
    id: "run-1",
    job: "shop_orders_load",
    queuedAt: "2026-11-18T14:00:00.000Z",
    status: "succeeded",
  },
};

/** Loads in place of Dagster's, whose start answers with run-1, queued. */
function madeUpLoads(): NonNullable<Context["loads"]> {
  return {
    list: vi.fn(),
    locations: vi.fn(),
    start: vi.fn().mockResolvedValue({ id: "run-1", status: "queued" }),
    switchSchedule: vi.fn(),
    reload: vi.fn(),
  };
}

const startLoad = (id: string) => runs("load.start", { load: "shop_orders_load" }, id);

/** Follows run-1 as going until `end` is called. */
function madeUpRun() {
  const state: { now: FollowedNow } = { now: GOING };
  const read = vi.fn(async () => Promise.resolve(state.now));
  const end = () => {
    state.now = LOADED;
  };
  return { follow: { every: 5, read }, loads: madeUpLoads(), read, end };
}

/** A judge that says yes only when what the person said holds these words. */
const yesWhenSaid =
  (words: string): Judge =>
  async ({ person }) =>
    Promise.resolve(person.includes(words) ? YES : { allow: false });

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
    await eventually(() => {
      expect(questionsIn(chat.events).map(({ id }) => id)).toEqual([...ids]);
    });
  };
  return { ...chat, judge, ran, title, say, asked };
}

describe("a write the person already asked for", () => {
  it("runs an asked-for cube removal without a card", async () => {
    const line = "Ran without asking: Remove the cube spare";
    const t = await started(DEV, [
      runs("cube.remove", { cube: "spare" }, "call-3"),
      fauxAssistantMessage("Removed."),
    ]);
    await writeFile(join(t.repoDir, "model", "cubes", "spare.yml"), SPARE);
    await t.say("Delete the cube spare.");
    expect(questionsIn(t.events)).toEqual([]);
    const removals = t.ran.filter(({ command }) => command === "cube.remove");
    expect(removals).toHaveLength(1);
    // The call reached the command, which got as far as checking the model with Cube. The test's
    // Cube has no model to check, so the rename below is the test of a write that lands.
    expect(removals[0]?.envelope).toMatchObject({ ok: false });
    expect(JSON.stringify(removals[0]?.envelope)).toContain(
      "Cube couldn't run the model without spare",
    );
    await eventually(() => {
      expect(t.events).toContainEqual({ type: "unasked", callId: "call-3", text: line });
    });
    // On reload the step itself says so, and the chat gets no line of its own for it.
    const history = (await t.agent.get(DEV, t.id))?.history ?? [];
    expect(history).toContainEqual({
      type: "tool",
      callId: "call-3",
      tool: "cube.remove",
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
    expect(await t.title()).toBe("Weekly revenue");
    expect(t.events).toContainEqual<unknown>(
      expect.objectContaining({ type: "tool_end", callId: "call-1", ok: true }),
    );
  });

  it("asks as before with no key", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const t = await openChat(cube, MAYA, [rename("Weekly revenue", "call-1")]);
    await t.agent.send(MAYA, t.id, { text: "Rename weekly sales to Weekly revenue." });
    await t.agent.idle(MAYA, t.id);
    await eventually(() => {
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
    expect(await t.title()).toBe("Weekly sales");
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
    const t = await started(
      MAYA,
      [
        runs("command.describe", { name: "app.set" }, "describe-app"),
        runs("code.run", { code: "..." }, "call-1"),
      ],
      { sandbox },
    );
    await t.say("Rename weekly sales to Weekly revenue.");
    await t.asked(["write-call-1"]);
    expect(t.judge).not.toHaveBeenCalled();
    expect(await t.title()).toBe("Weekly sales");
  });

  it("asks once about a batch of cube drafts", async () => {
    const t = await started(DEV, [
      runs("cube.draft", CATALOG, "draft"),
      calls("publish_cube_drafts", { drafts: CHANGES }, "batch"),
    ]);
    await t.say("Publish the catalog cube and join orders to coverage.");
    await eventually(() => {
      expect(questionsIn(t.events)).toHaveLength(1);
    });
    expect(t.judge).not.toHaveBeenCalled();
  });
});

describe("a turn Dipper started", () => {
  it("judges a one-off routine's write on the routine's prompt, never an older message", async () => {
    const t = await started(MAYA, [
      rename("Weekly revenue", "call-1"),
      fauxAssistantMessage("Renamed."),
      rename("Revenue, weekly", "call-2"),
    ]);
    t.judge.mockImplementation(yesWhenSaid("Rename weekly sales"));
    await t.say("Rename weekly sales to Weekly revenue.");
    expect(await t.title()).toBe("Weekly revenue");
    const routine = oneOff(t.id, "Check how conversion held up.");
    const at = new Date("2026-11-19T14:00:00.000Z");
    await t.agent.routineRunner.start(routine, { requestId: "once-1", at });
    // The person's older message asked for a rename, but the routine's prompt didn't.
    await t.asked(["write-call-2"]);
    expect(t.judge).toHaveBeenLastCalledWith(
      expect.objectContaining({ person: "Check how conversion held up.", agentBefore: "" }),
      expect.anything(),
    );
    expect(await t.title()).toBe("Weekly revenue");
  });

  it("runs a one-off routine's write its prompt asked for", async () => {
    const t = await started(MAYA, [
      fauxAssistantMessage("Sure, I'll do that tomorrow."),
      rename("Weekly revenue", "call-1"),
      fauxAssistantMessage("Renamed."),
    ]);
    t.judge.mockImplementation(yesWhenSaid("Rename weekly sales"));
    await t.say("Tomorrow, remind me about the rename.");
    const routine = oneOff(t.id, "Rename weekly sales to Weekly revenue.");
    const at = new Date("2026-11-19T14:00:00.000Z");
    const run = await t.agent.routineRunner.start(routine, { requestId: "once-1", at });
    await routineTurn(run);
    expect(questionsIn(t.events)).toEqual([]);
    expect(t.judge).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        person: "Rename weekly sales to Weekly revenue.",
        agentBefore: "",
      }),
      expect.anything(),
    );
    expect(await t.title()).toBe("Weekly revenue");
  });

  it("judges a followed run's write on the message that started the run, not a later one", async () => {
    const run = madeUpRun();
    const t = await started(
      DEV,
      [
        startLoad("call-1"),
        fauxAssistantMessage("Started the load."),
        fauxAssistantMessage("About forty."),
        rename("Weekly revenue", "call-2"),
        fauxAssistantMessage("Loaded, and renamed."),
      ],
      run,
    );
    const asked = "Load the shop's orders, then rename weekly sales to Weekly revenue.";
    t.judge.mockImplementation(yesWhenSaid("rename weekly sales"));
    await t.say(asked);
    await eventually(() => {
      expect(run.read).toHaveBeenCalled();
    });
    await t.say("How many orders came in yesterday?");
    run.end();
    await eventually(async () => {
      expect(await t.title()).toBe("Weekly revenue");
    });
    expect(questionsIn(t.events)).toEqual([]);
    expect(t.judge).toHaveBeenLastCalledWith(
      expect.objectContaining({ person: asked, command: "app.set" }),
      expect.anything(),
    );
  });

  it("asks, without the judge, after a followed run the person allowed on a card", async () => {
    const run = madeUpRun();
    const t = await started(
      DEV,
      [
        startLoad("call-1"),
        fauxAssistantMessage("Started the load."),
        rename("Weekly revenue", "call-2"),
      ],
      { ...run, verdict: { allow: false } },
    );
    await t.say("Load the shop's orders, then rename weekly sales to Weekly revenue.");
    await t.asked(["write-call-1"]);
    t.judge.mockResolvedValue(YES);
    await t.agent.answer(DEV, t.id, "write-call-1", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(DEV, t.id);
    await eventually(() => {
      expect(run.read).toHaveBeenCalled();
    });
    run.end();
    // The person's last word before the run was "Allow" on a card, not the message they typed.
    await t.asked(["write-call-1", "write-call-2"]);
    expect(t.judge).toHaveBeenCalledOnce();
    expect(await t.title()).toBe("Weekly sales");
  });

  it("asks, without the judge, after a followed run started past a refusal", async () => {
    const run = madeUpRun();
    const t = await started(
      DEV,
      [
        rename("Weekly revenue", "call-1"),
        startLoad("call-2"),
        fauxAssistantMessage("Started the load."),
        rename("Weekly revenue", "call-3"),
      ],
      { ...run, verdict: { allow: false } },
    );
    await t.say("Rename weekly sales to Weekly revenue, and load the shop's orders.");
    await t.asked(["write-call-1"]);
    t.judge.mockResolvedValue(YES);
    await t.agent.answer(DEV, t.id, "write-call-1", [{ question: 0, picked: ["Don't allow"] }]);
    await t.agent.idle(DEV, t.id);
    // After "Don't allow", the load starts only once the person allows it on its own card.
    await t.asked(["write-call-1", "write-call-2"]);
    await t.agent.answer(DEV, t.id, "write-call-2", [{ question: 0, picked: ["Allow"] }]);
    await t.agent.idle(DEV, t.id);
    await eventually(() => {
      expect(run.read).toHaveBeenCalled();
    });
    run.end();
    await t.asked(["write-call-1", "write-call-2", "write-call-3"]);
    expect(t.judge).toHaveBeenCalledOnce();
    expect(await t.title()).toBe("Weekly sales");
  });
});
