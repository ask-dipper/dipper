import { expect, it } from "bun:test";
import { permissionAnswer } from "./permission-choices.ts";

it.each([
  ["Allow", true, false, false],
  ["Allow once", true, false, false],
  ["Allow always for this routine", true, true, false],
  ["Create & test now", true, false, true],
  ["Create without running now", true, false, false],
  ["Don't allow", false, false, false],
  ["Allow always", false, false, false],
] satisfies [string, boolean, boolean, boolean][])(
  "interprets the saved option %s",
  (choice, allowed, alwaysForRoutine, wantsTestRun) => {
    expect(permissionAnswer([{ question: 0, picked: [choice] }])).toMatchObject({
      allowed,
      alwaysForRoutine,
      wantsTestRun,
    });
  },
);

it("never treats a typed reply as picking the option with the same text", () => {
  expect(permissionAnswer([{ question: 0, other: "Allow always for this routine" }])).toMatchObject(
    {
      allowed: false,
      alwaysForRoutine: false,
      wantsTestRun: false,
    },
  );
});
