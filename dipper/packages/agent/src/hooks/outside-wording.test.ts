// What a person approves before a function changes something in another tool
// (concept/connections.md#making-changes).
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const NONE = { title: undefined, summary: undefined };
const LIST = 'ads PATCH /ads/1 {"status":"PAUSED"}\nads PATCH /ads/2 {"status":"PAUSED"}';
const input = { name: "workspace.pause", params: { roas: 2 }, code: "c", seen: "s" };

it("shows every change it sends, and what it was run with", () => {
  const { question, effect, sends } = writeQuestion("function.apply", input, {
    ...NONE,
    summary: LIST,
  });
  expect(question).toBe("Make 2 changes in other tools with workspace.pause?");
  expect(sends).toBe(LIST);
  expect(effect).toBe(
    'Run with {"roas":2}. Sends the 2 changes shown, once. Takes effect there straight away.',
  );
});

it("says what a routine may do each time, its limit, and what it would do now", () => {
  const { seen: _seen, ...given } = input;
  const task = { name: "command:function.apply", input: { ...given, limit: 5 } };
  const { effect } = writeQuestion(
    "routine.create",
    { name: "Pause weak ads", schedule: "0 9 * * *", task },
    { ...NONE, summary: "If it ran now, it would change nothing." },
  );
  expect(effect).toBe(
    [
      "Daily at 9:00 AM · workspace time",
      'Each time it runs: Let workspace.pause make up to 5 changes in other tools. Run with {"roas":2}. It makes none if it asks for more, or if its data is more than 48 hours old.',
      "If it ran now, it would change nothing.",
      "It does exactly this, as you, and doesn’t ask again. Changing what it does asks you first.",
    ].join("\n\n"),
  );
});

it("names everyone who may make changes through a connection", () => {
  const share = { connection: "ads", people: ["ana@acme.com"], groups: ["marketing"] };
  const { question, effect } = writeQuestion("connection.share", share, NONE);
  expect(question).toBe("Change who may make changes through the connection ads?");
  expect(effect).toContain("- ana@acme.com\n- marketing");
  const nobody = writeQuestion("connection.share", { ...share, people: [], groups: [] }, NONE);
  expect(nobody.effect).toContain("Only developers and admins may");
});
