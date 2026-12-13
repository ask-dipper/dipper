// Which standing permission an answer on a routine's card saves (concept/routines.md).
import { expect, it } from "bun:test";
import { grantChosen } from "../conversations/permission-choices.ts";

const pending = (command: string, target: string) => ({
  routineId: "r-1",
  command,
  target,
  label: target,
});

it("saves the card's grant only on Allow always for this routine", () => {
  const publish = pending("app.publish", "app:weekly-sales");
  expect(grantChosen(publish, true)).toEqual(publish);
  expect(grantChosen(publish, false)).toBeUndefined();
  expect(grantChosen(undefined, true)).toBeUndefined();
});

it("saves nothing from a card opened before its command became never granted", () => {
  expect(grantChosen(pending("event.publish", "event:sale"), true)).toBeUndefined();
  expect(grantChosen(pending("skill.publish", "skill:pricing"), true)).toBeUndefined();
});
