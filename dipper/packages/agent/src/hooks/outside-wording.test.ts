// What a person approves before a function changes something in another tool
// (concept/connections.md#making-changes).
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const NONE = { title: undefined, summary: undefined };
const LIST = 'ads PATCH /ads/1 {"status":"PAUSED"}\nads PATCH /ads/2 {"status":"PAUSED"}';
const input = { name: "workspace.pause", params: { roas: 2 }, code: "c" };
const ask = (changes: object) =>
  writeQuestion("function.apply", { ...input, limit: 5 }, { ...NONE, summary: LIST, changes });

it("says what a function changes, where, its limit, and what a lasting yes means", () => {
  const { question, effect, sends, options } = ask({ tools: ["Meta Ads"] });
  expect(question).toBe("Let workspace.pause make changes in Meta Ads?");
  expect(sends).toBe(LIST);
  expect(effect).toBe(
    [
      'Run with {"roas":2}. Makes the 2 changes shown, and they take effect there straight away. It stops at 5 changes, and the changes it made by then stay.',
      "“Allow until its code changes” also lets it run again as you without asking, in chat or on a schedule, with any inputs and up to 5 changes each time. You won’t see those changes before they’re sent.",
    ].join("\n\n"),
  );
  expect(options.map(({ label }) => label)).toEqual([
    "Allow until its code changes",
    "Allow once",
    "Don't allow",
  ]);
});

it("says when what it does later depends on a reply", () => {
  expect(ask({ tools: ["Shop"], waits: true }).effect).toContain(
    "Starts with the 2 changes shown. What it does after that depends on what the tool answers",
  );
});

it("names each tool, and that what it reads in one can end up in the other", () => {
  const passes =
    "It uses Shop and Helpdesk, and can pass what your sign-in can read in one to the other.";
  const { question, effect } = ask({ tools: ["Shop", "Helpdesk"], passes });
  expect(question).toBe("Let workspace.pause make changes in Shop and Helpdesk?");
  expect(effect).toContain(`by then stay.\n\n${passes}\n\n“Allow`);
});

it("says what a routine may do each time, its limit, and what it would do now", () => {
  const task = { name: "command:function.apply", input: { ...input, limit: 5 } };
  const { effect } = writeQuestion(
    "routine.create",
    { name: "Pause weak ads", schedule: "0 9 * * *", task },
    { ...NONE, summary: "If it ran now, it would change nothing." },
  );
  expect(effect).toBe(
    [
      "Daily at 9:00 AM · workspace time",
      'Each time it runs: Let workspace.pause make up to 5 changes in other tools. Run with {"roas":2}. It stops at 5 changes, and the changes it made by then stay. It makes none if its data is more than 48 hours old.',
      "If it ran now, it would change nothing.",
      "It does exactly this, as you, and doesn’t ask again. Changing what it does asks you first.",
    ].join("\n\n"),
  );
});

it("names everyone who may make changes through a connection", () => {
  const share = { kind: "api", connection: "ads", people: ["ana@acme.com"], groups: ["marketing"] };
  const { question, effect } = writeQuestion("connection.share", share, NONE);
  expect(question).toBe("Change who may make changes through the connection ads?");
  expect(effect).toContain("- ana@acme.com\n- marketing");
  const nobody = writeQuestion("connection.share", { ...share, people: [], groups: [] }, NONE);
  expect(nobody.effect).toContain("Only developers and admins may");
});
