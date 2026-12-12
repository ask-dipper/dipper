// How the in-app agent ends a turn (concept/chat.md#a-run-in-progress): never on a promise, and
// never waiting on a run Dipper follows for it (concept/chat.md#a-followed-run).
import { describe, expect, it } from "bun:test";
import { rules } from "./rules.ts";
import { setRules, sharedRules } from "./sets.ts";

describe("ending a turn", () => {
  it("is in every conversation's rules", () => {
    const shared = sharedRules();
    expect(shared).toContain("Don't end a turn on what you'll do next: do it now.");
    expect(shared).toContain("Dipper says when a run you start ends: don't wait on it.");
  });

  it("never tells the agent to wait on a run", () => {
    expect(rules()).not.toContain("run.wait");
    expect(setRules("model")).toContain("Build it with draft.check, kind dbt, and end your turn.");
    expect(setRules("loads")).toContain("Dipper says when it ends.");
  });
});
