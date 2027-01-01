import { describe, expect, it } from "bun:test";
import type { Person } from "../access/access.ts";
import { canLock } from "./permissions.ts";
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

describe("who can change an app", () => {
  it("lets only the owner and admins lock, whatever an admin's role", () => {
    expect(canLock(app(), person())).toBe(false);
    expect(canLock(app(), person({ email: "maya@acme.com" }))).toBe(true);
    expect(canLock(app(), person({ admin: true }))).toBe(true);
    expect(canLock(app(), person({ admin: true, role: "viewer" }))).toBe(true);
    expect(canLock(app(), person({ email: "maya@acme.com", role: "viewer" }))).toBe(false);
  });
});
