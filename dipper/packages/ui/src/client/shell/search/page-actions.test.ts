import { describe, expect, it } from "bun:test";
import { sampleSession } from "../../../../stories/sample.ts";
import { pageActions } from "./page-actions.ts";
import { searchResults, type Action, type SearchData } from "./results.ts";

const EMPTY_DATA: SearchData = { apps: [], hubs: [], metrics: [], skills: [] };
const NO_PINS = { pinned: [], recent: [] };

function matchIds(actions: readonly Action[], query: string): string[] {
  return searchResults({ data: EMPTY_DATA, pins: NO_PINS, actions, query }).flatMap((group) =>
    group.rows.flatMap((row) => (row.kind === "action" ? [row.action.id] : [])),
  );
}

describe("pageActions", () => {
  it("finds every destination when searching and navigates to its path", () => {
    const visited: string[] = [];
    const actions = pageActions(
      sampleSession({ role: "developer", admin: true, groups: [] }),
      (path) => visited.push(path),
    );
    expect(matchIds(actions, "data health")[0]).toBe("data-health");
    expect(matchIds(actions, "routines")[0]).toBe("routines");
    expect(matchIds(actions, "alerts")).toContain("routines");
    expect(matchIds(actions, "data")).toContain("data");
    expect(matchIds(actions, "models")).toContain("data:models");
    expect(matchIds(actions, "staging")).toContain("data:staging");
    expect(matchIds(actions, "raw")).toContain("data:raw");
    expect(matchIds(actions, "lineage")).toContain("data:lineage");
    expect(matchIds(actions, "people")[0]).toBe("settings:people");
    expect(matchIds(actions, "stack")[0]).toBe("settings:stack");

    for (const id of [
      "data",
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
      "/data-health",
      "/routines",
      "/data/models",
      "/data?view=lineage",
      "/settings/stack",
    ]);
  });
});
