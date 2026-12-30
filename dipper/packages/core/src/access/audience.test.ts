import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { Audience } from "../schema/document.ts";
import { parseAccess } from "./access.ts";
import { matchesAudience, checkDelivery } from "./audience.ts";

const access = parseAccess(`
groups:
  finance: { scopes: [costs] }
scopes:
  costs: Costs
people:
  - {email: sam@acme.com, role: viewer, groups: [finance]}
  - {email: maya@acme.com, role: editor, admin: true}
  - {email: li@acme.com, role: developer}
  - {email: ana@acme.com, role: viewer, scopes: [warehouse]}
`);
const [sam, maya, li, ana] = access.people;
if (!sam || !maya || !li || !ana) {
  throw new Error("Missing person");
}

it("distinguishes exact roles, admin status, inherited scopes and effective warehouse access", () => {
  const names = (audience?: Audience) =>
    access.people.filter((p) => matchesAudience(p, audience)).map((p) => p.email.split("@")[0]);
  expect(names()).toHaveLength(4);
  expect(names({ admins: true })).toEqual(["maya"]);
  expect(names({ groups: ["finance"], roles: ["developer"] })).toEqual(["sam", "li"]);
  expect(names({ scopes: ["costs"] })).toEqual(["sam"]);
  expect(names({ scopes: ["warehouse"] })).toEqual(["ana"]);
  expect(names({ warehouse: true })).toEqual(["li", "ana"]);
  expect(names({ roles: ["editor"] })).toEqual(["maya"]);
  expect(names({})).toEqual([]);
});

it("fails closed on empty, misspelled and contradictory audiences", () => {
  for (const invalid of [
    {},
    { admins: false },
    { groups: [] },
    { roles: ["admin"] },
    { scope: ["pii"] },
  ]) {
    expect(Value.Check(Audience, invalid)).toBe(false);
  }
  expect(() => {
    checkDelivery(maya, access, { activation: "always", alwaysFor: { groups: ["absent"] } });
  }).toThrow();
  expect(() => {
    checkDelivery(maya, access, { audience: { scopes: ["finance"] } });
  }).toThrow();
  expect(() => {
    checkDelivery(maya, access, { alwaysFor: { admins: true } });
  }).toThrow();
});

it("reserves changes to distribution for admins even when unpinning", () => {
  const policy = { activation: "always" as const, alwaysFor: { groups: ["finance"] } };
  expect(() => {
    checkDelivery(maya, access, policy);
  }).not.toThrow();
  expect(() => {
    checkDelivery(li, access, policy);
  }).toThrow();
  expect(() => {
    checkDelivery(li, access, {}, policy);
  }).toThrow();
  expect(() => {
    checkDelivery(sam, access, { audience: { admins: true } });
  }).toThrow();
  expect(() => {
    checkDelivery(sam, access, {});
  }).not.toThrow();
});
