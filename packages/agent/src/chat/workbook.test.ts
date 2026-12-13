// Exercise the same commands the app sends, including the agent's ordinary write confirmations.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import { questionsIn, runs } from "../test/fixtures.ts";

const cube = sharedCube();

it("opens a new spreadsheet from chat and applies a confirmed edit against its revision", async () => {
  const person = "priya@acme.com";
  const app = "returns-plan";
  const title = "Returns plan";
  const formula = "=Sheet1!A1*2";
  const ops = [
    { op: "setCells", sheetId: "sheet-1", cells: { A1: { value: 25 } } },
    { op: "addSheet", sheetId: "plan", name: "Plan" },
    { op: "setCells", sheetId: "plan", cells: { B2: { formula, bold: true } } },
  ];
  const t = await openChat(cube, person, [
    runs("app.workbook.create", { app, title }, "start"),
    runs("app.get", { app }, "read"),
    runs("app.workbook.edit", { app, revision: 1, ops }, "edit"),
    fauxAssistantMessage("Saved."),
  ]);
  await t.agent.send(person, t.id, {
    text: "Make a Returns plan spreadsheet and double the first cell on a new Plan tab.",
  });
  await t.agent.idle(person, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  expect(questionsIn(t.events)[0]?.questions[0]?.question).toBe(
    "Create the spreadsheet Returns plan?",
  );
  await t.agent.answer(person, t.id, "write-start", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(person, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(2);
  });
  const edit = questionsIn(t.events)[1]?.questions[0];
  expect(edit?.question).toBe("Save changes to Returns plan?");
  const allowing = edit?.options[0]?.description;
  expect(allowing).toContain("Set Sheet1!A1 to 25.");
  expect(allowing).toContain("Add the sheet Plan.");
  expect(allowing).toContain("Set Plan!B2 to =Sheet1!A1*2 (bold).");
  expect(allowing).toContain("immediately");
  expect(allowing).not.toContain("sheetId");
  await t.agent.answer(person, t.id, "write-edit", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(person, t.id);
  await eventually(() => {
    expect(t.events.some((event) => event.type === "run_end")).toBe(true);
  });
  expect(t.events.flatMap((event) => (event.type === "tool_end" ? [event.tool] : []))).toContain(
    "app.workbook.create",
  );
  const file = await readFile(join(t.repoDir, "apps", app, "app.yaml"), "utf8");
  expect(file).toContain("revision: 2");
  expect(file).toContain(formula);
  expect(t.events.filter((event) => event.type === "open")).toEqual([
    { type: "open", title, app, path: "/apps/returns-plan" },
  ]);
});
