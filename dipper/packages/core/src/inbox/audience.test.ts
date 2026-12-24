import { expect, test } from "bun:test";
import { parseAccess, policyNamesOf, type Person } from "../access/access.ts";
import { fixtureRepo } from "../commands/client-repo.ts";
import { readAccessFile } from "../access/file.ts";
import { commonViewer, sharedRead } from "./audience.ts";

function subsets(names: string[]) {
  return Array.from({ length: 2 ** names.length }, (_, bits) =>
    names.filter((_name, index) => (bits & (1 << index)) !== 0),
  );
}

test("the audience can only satisfy a group, scope or positive member policy that every participant satisfies", () => {
  const groups = subsets(["finance", "marketing"]);
  const scopes = subsets(["pii", "margin"]);
  const people = groups.flatMap((membership) =>
    scopes.map((held): Person => ({
      email: "member",
      role: "developer",
      admin: true,
      support: false,
      groups: ["everyone", ...membership],
      scopes: held,
      ownScopes: held,
    })),
  );
  const policies = subsets(["everyone", "finance", "marketing", "pii", "margin"]);
  for (const first of people) {
    for (const second of people) {
      const common = commonViewer([first, second]);
      expect(common.role).toBe("viewer");
      expect(common.admin || common.support).toBe(false);
      for (const policy of policies) {
        const sees = (person: Person) =>
          policy.some((name) => policyNamesOf(person).includes(name));
        expect(!sees(common) || (sees(first) && sees(second))).toBe(true);
      }
    }
  }
  expect(() => commonViewer([])).toThrow();
});

test("Acme groups and carried scopes are intersected separately, adding a member can only narrow the answer", async () => {
  const { people } = parseAccess(await readAccessFile(await fixtureRepo()));
  const team = people.filter(({ email }) => /^(maya|dev)@/.test(email));
  expect(policyNamesOf(commonViewer(team))).toEqual(["everyone", "finance", "pii"]);
  expect(policyNamesOf(commonViewer(people))).toEqual(["everyone"]);
  const { people: mixed } = parseAccess(`people:
  - { email: a@x, role: viewer, groups: [billing] }
  - { email: b@x, role: editor, scopes: [pii] }
groups: { billing: { scopes: [pii] } }`);
  expect(policyNamesOf(commonViewer(mixed))).toEqual(["everyone", "pii"]);
});

test("even a non-monotone data source must return the same answer for each person or nothing is disclosed", async () => {
  const { people } = parseAccess(await readAccessFile(await fixtureRepo()));
  const read = async (person: Person) =>
    Promise.resolve(person.groups.includes("marketing") ? 5 : 12);
  expect(await sharedRead(people, read)).toBeUndefined();
  expect(await sharedRead(people, async () => Promise.resolve({ orders: 6 }))).toEqual({
    orders: 6,
  });
  const denied = async (person: Person) =>
    Promise.resolve(person.email.startsWith("sam") ? undefined : "private");
  expect(await sharedRead(people, denied)).toBeUndefined();
});
