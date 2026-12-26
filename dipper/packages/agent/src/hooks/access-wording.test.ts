import { expect, test } from "bun:test";
import { ACCESS_WORDINGS } from "./access-wording.ts";

const containing = (text: string): unknown => expect.stringContaining(text);
const ask = (op: unknown) => ACCESS_WORDINGS["access.edit"]?.({ ops: [op] });

test("Giving warehouse access says what it shows, however it is given.", () => {
  const shows = { effect: containing("They can query every warehouse table with SQL.") };
  const scopes = ["warehouse"];
  expect(ask({ op: "scope.give", scope: "warehouse", people: ["ana@acme.com"] })).toMatchObject({
    question: "Give warehouse to ana@acme.com?",
    ...shows,
  });
  expect(ask({ op: "person.add", email: "ana@acme.com", role: "editor", scopes })).toMatchObject(
    shows,
  );
  expect(ask({ op: "scope.give", scope: "payroll", people: ["ana@acme.com"] })).not.toMatchObject(
    shows,
  );
});
