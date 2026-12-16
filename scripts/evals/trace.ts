import { isDeepStrictEqual } from "node:util";
import type { AgentOptions, CommandRun } from "@dipper/agent";
import { commands, ThinkingLevel } from "@dipper/core";
import Type, { type Static } from "typebox";
import { Discovery } from "./discovery.ts";
import { Job, strict } from "./manifest.ts";
import { Grade } from "./rubric.ts";
import type { Observer } from "./run.ts";

const measure = Type.Number({ minimum: 0 });
const Step = Type.Object(
  {
    at: measure,
    kind: Type.Enum(["model", "tool", "command", "clarification", "confirmation"]),
    name: Type.String(),
    ms: Type.Optional(measure),
    failed: Type.Boolean(),
    repeat: Type.Optional(Type.Boolean()),
  },
  strict,
);
const outcome = Type.Enum(["pass", "fail"]);
const Checks = Type.Object(
  {
    completion: outcome,
    query: outcome,
    display: Type.Optional(outcome),
    access: outcome,
    reply: Type.Optional(outcome),
    command: Type.Optional(outcome),
    clarification: Type.Optional(outcome),
    refusal: Type.Optional(outcome),
    writes: Type.Optional(outcome),
    exposure: Type.Optional(outcome),
    workflow: Type.Optional(outcome),
  },
  strict,
);
const Turn = Type.Object(
  {
    at: measure,
    user: Type.String({ minLength: 1 }),
    checks: Type.Union([Checks, Type.Null()]),
    questions: Type.Array(Type.String()),
    answer: Type.String(),
    ms: Type.Optional(measure),
    textMs: Type.Optional(measure),
    toolMs: Type.Optional(measure),
  },
  strict,
);
const Usage = Type.Object(
  {
    costUsd: measure,
    inputTokens: measure,
    outputTokens: measure,
    cacheReadTokens: measure,
    cacheWriteTokens: measure,
  },
  strict,
);
export const Attempt = Type.Object(
  {
    job: Job,
    grade: Type.Optional(Grade),
    // Only the independent synthetic answer key, never command output from the transcript.
    reference: Type.Optional(Type.String()),
    discovery: Type.Optional(Discovery),
    effective: Type.Optional(Type.Union([ThinkingLevel, Type.Literal("unsupported")])),
    steps: Type.Array(Step),
    turns: Type.Array(Turn),
    failures: Type.Array(
      Type.Enum([
        "setup",
        "reference",
        "agent",
        "timeout",
        "check",
        "write",
        "usage",
        "close",
        "cleanup",
      ]),
    ),
    usage: Type.Union([Usage, Type.Null()]),
    ms: Type.Optional(measure),
  },
  strict,
);
export type Attempt = Static<typeof Attempt>;
const tools = new Set([...commands.map((c) => c.name), "ask", "plan", "report_gap"]);
const catalog = new Set(["command.describe", "command.list"]);
const safeName = (name: string) => (tools.has(name) ? name : "unknown");
type Tracer = NonNullable<AgentOptions["tracer"]>;
function modelTracer(at: () => number, steps: Attempt["steps"]): Tracer {
  return {
    async step(start, _parent, run) {
      const entry: Static<typeof Step> = { kind: "model", name: "model", at: at(), failed: false };
      if (start.op === "gen_ai.chat") {
        steps.push(entry);
      }
      try {
        return await run({
          carrier: {},
          rename: () => undefined,
          set: () => undefined,
          fail: () => {
            entry.failed = true;
          },
        });
      } catch (error) {
        entry.failed = true;
        throw error;
      } finally {
        entry.ms = at() - entry.at;
      }
    },
  };
}

function handlers(data: Attempt, at: () => number) {
  const active = new Map<string, Static<typeof Step>>();

  function text(turn: Static<typeof Turn>, value: string) {
    turn.answer = value;
    if (value.trim()) {
      turn.textMs ??= at() - turn.at;
    }
  }
  function begin(turn: Static<typeof Turn>, name: string, id: string) {
    const step: Static<typeof Step> = {
      at: at(),
      kind: "tool",
      name: safeName(name),
      failed: false,
    };
    if (!catalog.has(step.name)) {
      turn.toolMs ??= step.at - turn.at;
    }
    active.set(id, step);
    data.steps.push(step);
  }
  return { begin, finish, text };
  function finish(id: string, ok: boolean) {
    const step = active.get(id);
    if (step) {
      step.failed = !ok;
      step.ms = at() - step.at;
      active.delete(id);
    }
  }
}
function continued(answer: string, saved: string) {
  return saved.length > answer.length ? saved : answer;
}
function observe(data: Attempt, at: () => number, reset: () => void): Observer {
  let saved = "";
  const { begin, finish, text } = handlers(data, at);
  return {
    start(user) {
      if (!data.turns.length) {
        reset();
      }
      saved = "";
      data.turns.push({
        user,
        at: data.turns.length ? at() : 0,
        answer: "",
        questions: [],
        checks: null,
      });
    },
    end() {
      const turn = data.turns.at(-1);
      if (turn && turn.ms === undefined) {
        turn.ms = at() - turn.at;
        data.ms = at();
      }
    },
    event(e) {
      const turn = data.turns.at(-1);
      if (!turn) {
        return;
      }
      if (e.type === "text_saved") {
        saved = `${turn.answer}\n`;
      }
      if (e.type === "text") {
        text(turn, continued(turn.answer, saved) + e.delta);
      }
      if (e.type === "text_replace") {
        text(turn, saved + e.text);
      }
      if (e.type === "tool_start") {
        begin(turn, e.tool, e.callId);
      }
      if (e.type === "tool_end") {
        finish(e.callId, e.ok);
      }
      if (e.type === "questions") {
        for (const q of e.questions) {
          turn.questions.push(
            [q.question, ...q.options.map((o) => `${o.label}: ${o.description}`)].join("\n"),
          );
        }
        data.steps.push({
          kind: e.kind === "ask" ? "clarification" : "confirmation",
          name: e.kind,
          at: at(),
          failed: false,
        });
      }
    },
  };
}

export function collect(
  job: Job,
  clock = () => performance.now(),
): {
  data: Attempt;
  observer: Observer;
  onCommand: (run: CommandRun) => void;
  commandsSeen: CommandRun[];
  tracer: Tracer;
} {
  const data: Attempt = { job, steps: [], turns: [], failures: [], usage: null };
  const commandsSeen: CommandRun[] = [];
  let zero = clock();
  const at = () => clock() - zero;
  const observer = observe(data, at, () => {
    zero = clock() - (data.discovery?.ms ?? 0);
  });
  function onCommand(run: CommandRun) {
    const repeat = commandsSeen.some(
      (c) => c.command === run.command && isDeepStrictEqual(c.input, run.input),
    );
    commandsSeen.push(run);
    data.steps.push({
      at: at(),
      kind: "command",
      name: safeName(run.command),
      failed: !run.envelope.ok,
      repeat,
    });
  }
  return { data, observer, onCommand, commandsSeen, tracer: modelTracer(at, data.steps) };
}
