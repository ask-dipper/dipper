// Each Monday Dipper looks for one thing worth finding out about the ads. A test then goes its own way:
// asked, started, ended by itself, and answered. Only an answer ever changes a budget.
import type { Routine } from "../../layers/routine.ts";
import type { Rules } from "../../layers/rules.ts";
import type { Workflow } from "../../layers/workflow.ts";

const which = { test: { $from: "input.test" } };
const ran = { $from: "wait.go", atLeast: 1 };
const less = { $from: "check.less", atLeast: 1 };

export const watchAds: Workflow = {
  title: "Look for ads to test",
  steps: [
    { id: "found", task: "test.suggest", input: {} },
    { id: "go", task: "test.start", when: { $from: "found.count", atLeast: 1 }, input: { $from: "found.test" } },
  ],
};

export const testAds: Workflow = {
  title: "Test what ads bring",
  tell: true,
  steps: [
    { id: "read", task: "test.read", input: which },
    { id: "off", task: "ads.change", input: { $from: "read" } },
    { id: "begun", task: "test.begun", input: { ...which, at: { $from: "off.at" } } },
    { id: "told", task: "message.send", input: { title: { $from: "begun.title" }, body: { $from: "begun.body" } } },
    { id: "wait", task: "test.wait", input: which },
    { id: "on", task: "test.end", when: ran, input: which },
    { id: "check", task: "test.check", when: ran, input: which },
    { id: "learned", task: "message.send", when: ran, input: { title: { $from: "check.title" }, body: { $from: "check.body" } } },
    { id: "cut", task: "ads.change", when: less, input: { $from: "check.change" } },
  ],
};

export const stopTest: Workflow = {
  title: "Stop an ad test",
  tell: true,
  steps: [{ id: "end", task: "test.end", input: which }],
};

export const undoCut: Workflow = {
  title: "Undo a budget cut",
  tell: true,
  steps: [
    { id: "undo", task: "change.undo", input: { change: { $from: "input.change" }, why: { $from: "input.why" } } },
    { id: "make", task: "ads.change", input: { $from: "undo" } },
  ],
};

export const everyMonday = (timezone: string): Routine => ({
  title: "Look for ads to test", weekly: { weekday: 1, hour: 8, minute: 0, timezone }, workflow: "watch-ads", input: {},
});

/** Every change to ads is asked. These say when it takes more than the buyer's own yes. */
export const adRules: Rules = {
  rules: [
    { when: [{ fact: "paused", over: 50_000 }], then: { approve: ["ads.approve"] } },
    { when: [{ fact: "cut", over: 0 }, { fact: "cut", days: 30, over: 5000 }], then: { approve: ["ads.approve"] } },
    { when: [{ fact: "raised", over: 5000 }], then: { approve: ["ads.approve"] } },
  ],
  otherwise: "ask",
};
