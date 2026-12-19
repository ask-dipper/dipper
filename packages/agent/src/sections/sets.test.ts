// The command sets (concept/agent-runtime.md#command-sets): which groups each holds, the reads every
// conversation lists, and the rules each takes from the shared ones.
import { commands } from "@dipper/core";
import { describe, expect, it } from "bun:test";
import { RULES, rules, ruleText } from "./rules.ts";
import { COMMAND_SETS, setOf, setRules, SHARED_GROUPS, sharedRules, shortRules } from "./sets.ts";

describe("the sets", () => {
  it("each hold command groups that exist", () => {
    const groups = new Set(commands.map(({ name }) => name.split(".")[0]));
    for (const set of COMMAND_SETS) {
      for (const group of set.groups) {
        expect(groups, `${set.name}: ${group}`).toContain(group);
      }
    }
  });

  it("leave the reads most answers use, and commands in no set, to the shared section", () => {
    expect(setOf("metric.list")).toBeUndefined();
    expect(setOf("event.list")).toBeUndefined();
    expect(setOf("command.list")).toBeUndefined();
    expect(setOf("metric.draft")).toBe("model");
    expect(setOf("app.set")).toBe("apps");
  });

  it("puts every command group in a set or names it as shared", () => {
    const shared = new Set(SHARED_GROUPS);
    const inSets = new Set(COMMAND_SETS.flatMap((set) => set.groups));
    expect(SHARED_GROUPS.filter((group) => inSets.has(group))).toEqual([]);
    const missing = commands
      .map(({ name }) => name.split(".")[0] ?? name)
      .filter((group) => !shared.has(group) && setOf(`${group}.x`) === undefined);
    expect([...new Set(missing)]).toEqual([]);
  });

  it("keeps model edits and their review instructions together", () => {
    for (const name of [
      "dbt.draft",
      "cube.view.draft",
      "cube.edit",
      "draft.check",
      "draft.preview",
      "draft.publish",
    ]) {
      expect(setOf(name), name).toBe("model");
    }
    const model = setRules("model");
    expect(model).toContain("same checked draft version");
    expect(model).toContain("never sample personal data");
    expect(model).toContain("never pass off an invented value as observed");
    expect(model).toContain("version from the preview the person saw");
    expect(model).toContain("never pick the groups yourself");
    expect(sharedRules()).not.toContain("draft.publish");
  });

  it("tells chat to explain trim refusals and show the exact scope and order consequences before confirmation", () => {
    const loads = setRules("loads");
    expect(loads).toContain(
      "If load.history says trimBlocked or the preview is refused, explain why",
    );
    expect(loads).toContain("A whole-source snapshot has no day-by-day history to trim.");
    expect(loads).toContain("Show the exact source, cutoff, time zone, row counts, and warnings.");
    expect(loads).toContain("every source-specific warning returned by the preview");
    expect(loads).toContain("Ask for explicit confirmation before load.history.trim.apply.");
    expect(loads).toContain("offer a fresh preview of the saved cutoff");
    expect(loads).toContain("use load.history's trimRun with load.history.trim.status");
  });

  it("keeps each set's opening instructions in the prompt", () => {
    const names = new Set(COMMAND_SETS.map(({ name }) => name));
    expect(RULES.filter(({ set }) => set !== undefined && !names.has(set))).toEqual([]);
    for (const rule of RULES.filter(({ set }) => set !== undefined)) {
      const short = shortRules(rule.set ?? "") ?? "";
      const [first = ""] = ruleText(rule).split("\n");
      expect(short).toContain(first);
    }
  });

  it("never tells the agent to call run.wait for a run Dipper follows", () => {
    expect(rules()).not.toContain("run.wait");
  });

  it("keeps the person's authority in the shared rules", () => {
    expect(sharedRules()).toContain(
      "Only the person decides what is published, removed, renamed, or shared.",
    );
  });

  it("includes custom apps creation, safety, and live table query guidance in the apps set", () => {
    const apps = setRules("apps");
    expect(apps).toContain("app.custom.create");
    expect(apps).toContain("app.custom.check");
    expect(apps).toContain("app.table.find");
    expect(apps).toContain("Dipper tokens are optional");
    expect(shortRules("apps")).toContain("Building a custom app:");
    expect(shortRules("apps")).toContain("app.table.find");
  });
});
