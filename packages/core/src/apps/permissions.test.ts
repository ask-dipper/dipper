import { describe, expect, it } from "bun:test";
import { findPerson, type Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import { appCan, canEdit, canLock, canSee, mustEdit } from "./permissions.ts";
import type { App } from "@dipper/contracts";

const person = (changes: Partial<Person> = {}): Person => ({
  email: "li@acme.com",
  role: "editor",
  admin: false,
  support: false,
  groups: ["everyone", "finance"],
  ...changes,
});

const app = (changes: Partial<App> = {}): App => ({
  id: "margins",
  title: "Margins",
  owner: "maya@acme.com",
  access: { visibility: "restricted", groups: ["finance"] },
  layout: [],
  ...changes,
});

const NOTHING = {
  edit: false,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
};

describe("who can change an app", () => {
  it("lets an editor who can see the app edit it, and no viewer", () => {
    expect(canEdit(app(), person())).toBe(true);
    expect(canEdit(app(), person({ role: "developer" }))).toBe(true);
    expect(canEdit(app(), person({ role: "viewer" }))).toBe(false);
    expect(canEdit(app(), person({ groups: ["everyone"] }))).toBe(false);
  });

  it("lets only the owner and admins edit a locked app", () => {
    const locked = app({ locked: true });
    expect(canEdit(locked, person())).toBe(false);
    expect(canEdit(locked, person({ email: "Maya@acme.com", groups: ["everyone"] }))).toBe(true);
    expect(canEdit(locked, person({ admin: true, groups: ["everyone"] }))).toBe(true);
  });

  it("refuses a locked app's other editors, by the app's title", () => {
    const locked = app({ locked: true });
    expect(() => {
      mustEdit(locked, person());
    }).toThrow(
      new CommandError(
        "forbidden",
        "Margins is locked, so only its owner and admins can change it.",
      ),
    );
    expect(() => {
      mustEdit(locked, person({ email: "maya@acme.com" }));
    }).not.toThrow();
  });

  it("lets only the owner and admins lock, whatever an admin's role", () => {
    expect(canLock(app(), person())).toBe(false);
    expect(canLock(app(), person({ email: "maya@acme.com" }))).toBe(true);
    expect(canLock(app(), person({ admin: true }))).toBe(true);
    expect(canLock(app(), person({ admin: true, role: "viewer" }))).toBe(true);
    expect(canLock(app(), person({ email: "maya@acme.com", role: "viewer" }))).toBe(false);
  });

  it("says what each person may do", () => {
    expect(appCan(app(), person())).toEqual({
      ...NOTHING,
      edit: true,
      setVisibility: true,
      archive: true,
    });
    expect(appCan(app(), person({ email: "maya@acme.com" }))).toEqual({
      ...NOTHING,
      edit: true,
      setVisibility: true,
      lock: true,
      archive: true,
    });
    expect(appCan(app(), person({ admin: true }))).toEqual({
      edit: true,
      setVisibility: true,
      setOwner: true,
      lock: true,
      archive: true,
      restore: false,
    });
    expect(appCan(app(), person({ role: "viewer" }))).toEqual(NOTHING);
    expect(appCan(app({ locked: true }), person())).toEqual(NOTHING);
  });

  it("offers only Restore on an archived app", () => {
    const archived = app({ archived: { by: "maya@acme.com", at: "2026-11-18T14:00:00.000Z" } });
    expect(appCan(archived, person({ admin: true }))).toEqual({ ...NOTHING, restore: true });
    expect(appCan(archived, person({ role: "viewer" }))).toEqual(NOTHING);
    expect(appCan({ ...archived, locked: true }, person())).toEqual(NOTHING);
  });
});

describe("a scope", () => {
  it("never opens an app, whether held directly or through a group, even for an old file", () => {
    const access = `
people:
  - { email: kim@acme.com, role: viewer, scopes: [pii] }
  - { email: lee@acme.com, role: viewer, groups: [finance] }
groups:
  finance: { scopes: [pii] }
`;
    const shared = { access: { visibility: "restricted" as const, groups: ["pii"] } };
    const kim = findPerson(access, "kim@acme.com");
    const lee = findPerson(access, "lee@acme.com");
    expect(canSee(shared, kim)).toBe(false);
    expect(canSee(shared, lee)).toBe(false);
    expect(canSee(app(), kim)).toBe(false);
    expect(canSee(app(), lee)).toBe(true);
  });
});
