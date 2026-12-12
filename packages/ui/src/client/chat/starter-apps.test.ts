import { describe, expect, it } from "bun:test";
import { appsToOpen } from "./starter-apps.ts";

const APPS = [
  { id: "weekly-sales", title: "Weekly sales" },
  { id: "returns", title: "Returns" },
  {
    id: "old",
    title: "Old report",
    archived: { at: "2026-10-01T00:00:00.000Z", by: "sam@acme.com" },
  },
];

describe("the apps a starter may name", () => {
  it("are the person's pinned and recent apps", () => {
    expect(appsToOpen(APPS, { pinned: ["returns"], recent: [] })).toEqual(["Returns"]);
    expect(appsToOpen(APPS, { pinned: [], recent: ["weekly-sales", "gone"] })).toEqual([
      "Weekly sales",
    ]);
  });

  it("are every app that isn't archived for someone with neither", () => {
    expect(appsToOpen(APPS, { pinned: [], recent: ["old"] })).toEqual(["Weekly sales", "Returns"]);
  });
});
