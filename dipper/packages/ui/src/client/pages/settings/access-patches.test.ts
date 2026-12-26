import { expect, it } from "bun:test";
import { ACCESS } from "../../../../test/client/settings/people-sample.ts";
import { describes, holds, people } from "./access-patches.ts";

const FINANCE = { kind: "group", name: "finance", people: ["sam@acme.com"] } as const;

it("puts a person in a group everywhere the page says so, with the group's scopes", () => {
  const add = holds(FINANCE, true);
  const access = add(ACCESS);
  const sam = access.people.find(({ email }) => email === "sam@acme.com");
  expect(sam).toMatchObject({ groups: ["marketing", "finance"], groupScopes: ["profitability"] });
  expect(access.groups[0]?.people).toEqual(["maya@acme.com", "sam@acme.com"]);
  expect(add(access)).toEqual(access);
  expect(holds(FINANCE, false)(access)).toEqual(ACCESS);
});

it("gives a scope to a group, and so to its people", () => {
  const access = holds({ kind: "scope", name: "warehouse", groups: ["marketing"] }, true)(ACCESS);
  expect(access.groups[1]?.scopes).toEqual(["warehouse"]);
  expect(access.scopes[1]?.groups).toEqual(["marketing"]);
  expect(access.people[1]?.groupScopes).toEqual(["warehouse"]);
});

it("changes only what it names", () => {
  const access = people(["sam@acme.com"], { role: "editor" })(ACCESS);
  expect(access.people.map(({ role }) => role)).toEqual(["editor", "editor", "developer"]);
  expect(
    describes({ kind: "scope", name: "warehouse" }, "Raw rows")(ACCESS).scopes[1],
  ).toMatchObject({
    name: "warehouse",
    description: "Raw rows",
  });
});
