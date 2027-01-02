// A group's names in a file change in place, and every other character stays.
import { describe, expect, it } from "bun:test";
import { namesGroup, removeGroupIn, renameGroupIn } from "./group-names.ts";

const CUBES = `cubes:
  - name: margins
    # Only finance sees costs.
    access_policy:
      - group: finance
        member_level: { includes: "*" }
      - group: brand
        member_level: { excludes: [cost] }
  - name: open
    access_policy:
      - groups: [brand, finance]
`;

const HUB = `id: sales
title: Sales
access:
  visibility: restricted
  groups:
    - finance
    - brand
`;

describe("namesGroup", () => {
  it("finds a group only where groups go", () => {
    expect(namesGroup("app", "id: brand\naccess: { groups: [finance] }\n", "brand")).toBe(false);
    expect(namesGroup("app", "access: { groups: [brand] }\n", "brand")).toBe(true);
    expect(namesGroup("model", CUBES, "brand")).toBe(true);
  });
});

describe("renameGroupIn", () => {
  it("renames a policy's group and a group in a policy's list", () => {
    expect(renameGroupIn("model", CUBES, "brand", "growth")).toBe(
      CUBES.replace("group: brand", "group: growth").replace(
        "[brand, finance]",
        "[growth, finance]",
      ),
    );
  });

  it("quotes a new name that YAML would read as something else", () => {
    const app = "access: { groups: [brand, finance] }\n";
    expect(renameGroupIn("app", app, "brand", "true")).toBe(
      'access: { groups: ["true", finance] }\n',
    );
    expect(renameGroupIn("access", "groups:\n  brand: Ads\n", "brand", "null")).toBe(
      'groups:\n  "null": Ads\n',
    );
  });

  it("renames inside a skill's front matter, and leaves its body as it is", () => {
    const skill = "---\nname: recap\naccess: { groups: [brand] }\n---\n\nAsk brand about it.\n";
    expect(renameGroupIn("skill", skill, "brand", "growth")).toBe(
      skill.replace("[brand]", "[growth]"),
    );
  });
});

describe("removeGroupIn", () => {
  it("drops a list's line when it has one item to a line", () => {
    expect(removeGroupIn("hub", HUB, "brand", "hubs/sales.yaml")).toEqual({
      text: HUB.replace("    - brand\n", ""),
    });
  });

  it("writes a list on one line again without the group, and leaves an app with none", () => {
    const app = "id: x\naccess: { visibility: restricted, groups: [brand] } # who\n";
    expect(removeGroupIn("app", app, "brand", "apps/x/app.yaml")).toEqual({
      text: "id: x\naccess: { visibility: restricted, groups: [] } # who\n",
    });
  });

  it("refuses a policy line that names the group among others", () => {
    expect(removeGroupIn("model", CUBES, "brand", "model/cubes/m.yml")).toEqual({
      refused:
        "The open cube in model/cubes/m.yml names brand among other groups in one access policy line. Take brand out of that line first, with cube.edit.",
    });
  });

  it("drops the group's policy line, and refuses to leave a cube with none", () => {
    const one = CUBES.slice(0, CUBES.indexOf("  - name: open"));
    expect(removeGroupIn("model", one, "brand", "m.yml")).toEqual({
      text: one.replace("      - group: brand\n        member_level: { excludes: [cost] }\n", ""),
    });
    const only = "cubes:\n  - name: m\n    access_policy:\n      - group: brand\n";
    expect(removeGroupIn("model", only, "brand", "m.yml")).toEqual({
      refused:
        "The m cube in m.yml lets only brand see it. Give its access policy another group first.",
    });
  });
});
