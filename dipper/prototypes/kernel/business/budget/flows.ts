// Each morning Dipper looks. Each move then goes its own way: asked if it must, made, and checked a week later.
import type { Routine } from "../../layers/routine.ts";
import type { Rules } from "../../layers/rules.ts";
import type { Workflow } from "../../layers/workflow.ts";

const some = { $from: "found.count", atLeast: 1 };
const hurt = { $from: "check.hurt", atLeast: 1 };
const which = { move: { $from: "input.move" }, version: { $from: "input.version" } };
const undone = { moves: [{ move: { $from: "undo.move" }, version: { $from: "undo.version" } }] };

export const watchAds: Workflow = {
  title: "Watch ad budgets",
  steps: [
    { id: "ads", task: "ads.read", input: {} },
    { id: "found", task: "budget.suggest", input: { rows: { $from: "ads.rows" } } },
    { id: "drafts", task: "move.draft", when: some, input: { moves: { $from: "found.moves" } } },
    { id: "go", task: "move.start", when: some, input: { moves: { $from: "drafts.moves" } } },
  ],
};

export const moveBudget: Workflow = {
  title: "Move ad budget and check it",
  tell: true,
  steps: [
    { id: "read", task: "move.read", input: which },
    { id: "make", task: "budget.move", input: { $from: "read" } },
    { id: "made", task: "move.made", input: which },
    { id: "told", task: "message.send", input: { title: { $from: "made.title" }, body: { $from: "made.body" } } },
    { id: "check", task: "move.check", input: { move: { $from: "input.move" }, body: { $from: "read.body" }, moved_at: { $from: "make.moved_at" } } },
    { id: "learned", task: "message.send", input: { title: { $from: "check.title" }, body: { $from: "check.body" } } },
    { id: "undo", task: "move.undo", when: hurt, input: { move: { $from: "input.move" }, why: { $from: "check.why" } } },
    { id: "go", task: "move.start", when: hurt, input: undone },
  ],
};

export const undoMove: Workflow = {
  title: "Undo a budget move",
  tell: true,
  steps: [
    { id: "undo", task: "move.undo", input: { move: { $from: "input.move" }, why: { $from: "input.why" } } },
    { id: "go", task: "move.start", input: undone },
  ],
};

export const everyMorning = (timezone: string): Routine => ({
  title: "Watch ad budgets", weekly: { hour: 8, minute: 0, timezone }, workflow: "watch-ads", input: {},
});

export const moveRules: Rules = {
  rules: [
    { when: [{ fact: "amount", max: 200 }, { fact: "moved", days: 1, max: 600 }], then: "go" },
    { when: [{ fact: "moved", days: 7, per: "from", over: 1000 }], then: { approve: ["ads.approve"] } },
    { when: [{ fact: "amount", over: 2000 }], then: { approve: ["finance"] } },
  ],
  otherwise: "ask",
};
