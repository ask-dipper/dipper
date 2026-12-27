import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const removals: [string, unknown][] = [
  ["app.remove", { app: "orders", confirm: true }],
  ["source.remove", { source: "orders" }],
  ["source.pipe.remove", { pipe: "orders" }],
  ["cube.remove", { cube: "orders" }],
  ["access.edit", { ops: [{ op: "group.remove", group: "orders" }] }],
  ["access.edit", { ops: [{ op: "person.remove", email: "sam@acme.com" }] }],
];

it.each(removals)(
  "warns before %s without disclosing whether anything links to it",
  (command, input) => {
    const { effect } = writeQuestion(command, input, { title: undefined, summary: undefined });
    expect(effect).toContain("links");
    expect(effect).not.toMatch(/\b\d+ links|read by|notes? about/iu);
  },
);
