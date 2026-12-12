// Reading the apps a hub file with problems names (concept/apps.md#hubs).
import { describe, expect, it } from "bun:test";
import { appsNamedIn } from "./files.ts";

describe("appsNamedIn", () => {
  it("reads the apps of a file with problems, and nothing from one whose apps aren't ids", () => {
    expect(appsNamedIn("title: 3\napps: [sales, { app: ads }]\n")).toEqual(["sales", "ads"]);
    expect(appsNamedIn("apps: [sales, ../secrets]\n")).toBeUndefined();
    expect(appsNamedIn("apps: [sales, 3]\n")).toBeUndefined();
    expect(appsNamedIn("apps: [\n")).toBeUndefined();
  });
});
