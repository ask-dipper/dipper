import { describe, expect, it } from "bun:test";
import { sampleSession } from "../../../../stories/sample.ts";
import { pageActions } from "./page-actions.ts";
import { searchResults, type Action, type SearchData } from "./results.ts";

const EMPTY_DATA: SearchData = { apps: [], hubs: [], metrics: [], skills: [] };
const NO_PINS = { pinned: [], recent: [] };

const idsOf = (actions: readonly Action[]): string[] => actions.map(({ id }) => id);

function browseIds(actions: readonly Action[]): string[] {
  return searchResults({ data: EMPTY_DATA, pins: NO_PINS, actions, query: "" }).flatMap((group) =>
    group.rows.flatMap((row) => (row.kind === "action" ? [row.action.id] : [])),
  );
}

function matchIds(actions: readonly Action[], query: string): string[] {
  return searchResults({ data: EMPTY_DATA, pins: NO_PINS, actions, query }).flatMap((group) =>
    group.rows.flatMap((row) => (row.kind === "action" ? [row.action.id] : [])),
  );
}

describe("pageActions", () => {
  it("lists all top-level pages for a viewer without Data or admin sections", () => {
    const actions = pageActions(sampleSession({ role: "viewer", admin: false, groups: [] }));
    expect(browseIds(actions)).toEqual([
      "home",
      "inbox",
      "apps",
      "metrics",
      "knowledge",
      "data-health",
      "routines",
      "settings",
      "help",
    ]);
    expect(idsOf(actions)).not.toContain("data");
    expect(idsOf(actions)).not.toContain("data:models");
    expect(idsOf(actions)).not.toContain("settings:people");
    expect(idsOf(actions)).toContain("settings:profile");
    expect(idsOf(actions)).toContain("settings:appearance");
    expect(idsOf(actions)).toContain("settings:tokens");
  });

  it("finds the keys by the name the person sees them under, for admins and developers only", () => {
    const keysFor = (more: Parameters<typeof sampleSession>[0]) =>
      pageActions(sampleSession(more)).flatMap(({ id, title }) =>
        id === "settings:api" ? [title] : [],
      );
    expect(keysFor({ role: "viewer", admin: true })).toEqual(["AI and API keys"]);
    expect(keysFor({ role: "developer", admin: true })).toEqual(["AI and API keys"]);
    expect(keysFor({ role: "developer" })).toEqual(["Keys to your tools"]);
    expect(keysFor({ role: "editor" })).toEqual([]);
    expect(keysFor({ role: "viewer" })).toEqual([]);
    const developer = pageActions(sampleSession({ role: "developer" }));
    expect(matchIds(developer, "keys to your tools")[0]).toBe("settings:api");
    expect(matchIds(developer, "llm")).not.toContain("settings:api");
  });

  it("includes Data and admin Settings sections for an admin without warehouse access", () => {
    const actions = pageActions(sampleSession({ role: "editor", admin: true, groups: [] }));
    expect(browseIds(actions)).toContain("data");
    expect(browseIds(actions)).toContain("data-health");
    expect(browseIds(actions)).toContain("routines");
    expect(idsOf(actions)).not.toContain("data:models");
    expect(idsOf(actions)).toContain("settings:people");
    expect(idsOf(actions)).toContain("settings:api");
    expect(idsOf(actions)).toContain("settings:all-routines");
    expect(idsOf(actions)).toContain("settings:usage");
    expect(idsOf(actions)).toContain("settings:stack");
  });

  it("includes Data layers and developer Settings sections for a developer", () => {
    const actions = pageActions(sampleSession({ role: "developer", admin: false, groups: [] }));
    expect(browseIds(actions)).toContain("data");
    expect(browseIds(actions)).not.toContain("data:models");
    expect(idsOf(actions)).toContain("data:models");
    expect(idsOf(actions)).toContain("data:staging");
    expect(idsOf(actions)).toContain("data:raw");
    expect(idsOf(actions)).toContain("data:lineage");
    expect(idsOf(actions)).toContain("settings:mcp-servers");
    expect(idsOf(actions)).toContain("settings:stack");
    expect(idsOf(actions)).not.toContain("settings:people");
  });

  it("omits personal token and device sections when viewing as a picked person", () => {
    const actions = pageActions(sampleSession({ signedIn: false, picked: true, admin: true }));
    expect(idsOf(actions)).not.toContain("settings:tokens");
    expect(idsOf(actions)).not.toContain("settings:devices");
    expect(idsOf(actions)).not.toContain("settings:all-tokens");
    expect(idsOf(actions)).not.toContain("settings:all-devices");
  });

  it("finds every destination when searching and navigates to its path", () => {
    const visited: string[] = [];
    const actions = pageActions(
      sampleSession({ role: "developer", admin: true, groups: [] }),
      (path) => visited.push(path),
    );
    expect(matchIds(actions, "data health")[0]).toBe("data-health");
    expect(matchIds(actions, "routines")[0]).toBe("routines");
    expect(matchIds(actions, "alerts")).toContain("routines");
    expect(matchIds(actions, "knows")).toContain("knowledge");
    expect(matchIds(actions, "data")).toContain("data");
    expect(matchIds(actions, "models")).toContain("data:models");
    expect(matchIds(actions, "staging")).toContain("data:staging");
    expect(matchIds(actions, "raw")).toContain("data:raw");
    expect(matchIds(actions, "lineage")).toContain("data:lineage");
    expect(matchIds(actions, "people")[0]).toBe("settings:people");
    expect(matchIds(actions, "stack")[0]).toBe("settings:stack");

    for (const id of [
      "data",
      "knowledge",
      "data-health",
      "routines",
      "data:models",
      "data:lineage",
      "settings:stack",
    ]) {
      actions.find((action) => action.id === id)?.run();
    }
    expect(visited).toEqual([
      "/data",
      "/knowledge",
      "/data-health",
      "/routines",
      "/data/models",
      "/data?view=lineage",
      "/settings/stack",
    ]);
  });
});
