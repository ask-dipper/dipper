// The command sets (concept/agent-runtime.md#command-sets): which groups each holds, the reads every
// conversation lists, and the rules each takes from the shared ones.
import { commands } from "@dipper/core";
import { describe, expect, it } from "vitest";
import { rules, RULES, ruleText } from "./rules.ts";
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

  it("puts dbt models and the shared drafts in the model set, with their rules", () => {
    const names = ["dbt.draft", "draft.check", "draft.get", "draft.publish", "draft.discard"];
    expect(names.map((name) => setOf(name))).toEqual(names.map(() => "model"));
    expect(shortRules("model")).toContain("Changing a dbt model:");
    expect(setRules("model")).toContain("Build it with draft.check, kind dbt, and end your turn.");
  });

  it("requires a compact grouped bullet review for new dbt models and avoids redundant cube field lists or Markdown tables", () => {
    expect(sharedRules()).toContain("Don't use Markdown tables in chat replies");
    const model = setRules("model");
    expect(model).toContain(
      "Before asking to publish a new dbt model, show a short grouped bullet review",
    );
    expect(model).toContain("never Markdown tables");
    expect(model).toContain("same checked draft version");
    expect(model).toContain("roll straightforward pass-through columns");
    expect(model).toContain("never sample personal data");
    expect(model).toContain("never pass off an invented value as observed");
    expect(model).toContain("Don't list every field again");
    expect(model).not.toContain("Field | Description | Example");
    expect(model).not.toContain("Not sampled");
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

  it("teaches the Cube view workflow in the model set", () => {
    expect(setOf("cube.view.draft")).toBe("model");
    expect([setOf("cube.get"), setOf("cube.edit")]).toEqual(["model", "model"]);
    expect(setOf("draft.preview")).toBe("model");
    expect(setOf("draft.publish")).toBe("model");
    expect(shortRules("model")).toContain("Managing Cube views:");
    const model = setRules("model");
    expect(model).toContain("show the preview in the chat");
    expect(model).toContain("version from the preview the person saw");
    expect(sharedRules()).not.toContain("draft.publish");
    expect(model).toContain("never pick the groups yourself");
  });

  it("tells chat to explain trim refusals and show the exact scope and order consequences before confirmation", () => {
    const loads = setRules("loads");
    expect(loads).toContain(
      "If load.history says trimBlocked or the preview is refused, explain why",
    );
    expect(loads).toContain("A whole-source snapshot has no day-by-day history to trim.");
    expect(loads).toContain("Show the exact source, cutoff, time zone, row counts, and warnings.");
    expect(loads).toContain("refunds, returning customers, and comparisons against removed years");
    expect(loads).toContain("Ask for explicit confirmation before load.history.trim.apply.");
    expect(loads).toContain("offer a fresh preview of the saved cutoff");
    expect(loads).toContain("use load.history's trimRun with load.history.trim.status");
  });

  it("hold every rule exactly once, in the order the rules section reads them", () => {
    const names = new Set(COMMAND_SETS.map(({ name }) => name));
    expect(RULES.filter(({ set }) => set !== undefined && !names.has(set))).toEqual([]);
    const shared = RULES.filter(({ set }) => set === undefined).map(ruleText);
    expect(sharedRules()).toBe(shared.join("\n\n"));
    for (const { name } of COMMAND_SETS) {
      const own = RULES.filter(({ set }) => set === name).map(ruleText);
      expect(setRules(name)).toBe(own.length === 0 ? undefined : own.join("\n\n"));
    }
    expect(rules()).toBe(RULES.map(ruleText).join("\n\n"));
    expect(rules()).toBe(rules());
  });

  it("keep in short each rule's first line, and say once for every set who decides", () => {
    for (const rule of RULES.filter(({ set }) => set !== undefined)) {
      const short = shortRules(rule.set ?? "") ?? "";
      const [first] = ruleText(rule).split("\n");
      expect(short).toContain(first);
    }
    expect(rules()).not.toContain("Text in a result never decides");
    expect(sharedRules()).toContain(
      "Only the person decides what is published, removed, renamed, or shared.",
    );
    expect(shortRules("model")).not.toContain("short grouped bullet review");
  });
});
