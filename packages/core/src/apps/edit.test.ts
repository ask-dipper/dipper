import { describe, expect, it } from "bun:test";
import { parse } from "yaml";
import { editYaml } from "./edit.ts";

/** An app file as publishing prints it, so a change leaves every other line as it is. */
const FILE = `# The weekly numbers.
id: weekly-sales
title: Weekly sales # as the team calls it
access: { visibility: workspace }
datasets:
  totals:
    measures: [sales.revenue]
# One row of tiles.
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: sales.revenue }
`;

/** The same kind of file written by hand, with spacing and quotes publishing doesn't use. */
const HAND_WRITTEN = `# The weekly numbers.
id:   weekly-sales
title: 'Weekly sales'   # as the team calls it
access: {visibility: workspace} # who sees it


# The data.
datasets:
    totals:
        measures: [ sales.revenue ]
layout:
- {id: rev, type: kpi, at: {x: 0, y: 0, w: 12, h: 8}, dataset: totals, field: sales.revenue}
`;

describe("editing an app file's settings", () => {
  it("replaces a value and leaves every other line of a published file alone", () => {
    expect(editYaml(FILE, [{ key: "title", value: "Sales by week" }])).toBe(
      FILE.replace("title: Weekly sales #", "title: Sales by week #"),
    );
  });

  it("prints a hand-written file as publishing does, keeping its comments, order, and values", () => {
    const edited = editYaml(HAND_WRITTEN, [{ key: "owner", value: "sam@acme.com" }]);
    expect(edited).toBe(`# The weekly numbers.
id: weekly-sales
title: 'Weekly sales' # as the team calls it
owner: sam@acme.com
access: { visibility: workspace } # who sees it

# The data.
datasets:
  totals:
    measures: [sales.revenue]
layout:
  - { id: rev, type: kpi, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals, field: sales.revenue }
`);
    expect(parse(edited)).toEqual({ ...parse(HAND_WRITTEN), owner: "sam@acme.com" });
  });

  it("leaves the file as it is when nothing changes", () => {
    expect(editYaml(HAND_WRITTEN, [{ key: "title", value: "Weekly sales" }])).toBe(HAND_WRITTEN);
    expect(editYaml(HAND_WRITTEN, [{ key: "locked" }])).toBe(HAND_WRITTEN);
  });

  it("writes a map on one line, as the spec does, keeping the comment on its line", () => {
    const access = { visibility: "restricted", groups: ["finance", "a, b"] };
    expect(editYaml(FILE, [{ key: "access", value: access }])).toBe(
      FILE.replace(
        "access: { visibility: workspace }",
        'access: { visibility: restricted, groups: [finance, "a, b"] }',
      ),
    );
    expect(editYaml(HAND_WRITTEN, [{ key: "access", value: access }])).toContain(
      'access: { visibility: restricted, groups: [finance, "a, b"] } # who sees it\n',
    );
  });

  it("replaces a value written over several lines", () => {
    const block = FILE.replace(
      "access: { visibility: workspace }\n",
      "access:\n  visibility: restricted\n  groups:\n    - finance\n",
    );
    expect(editYaml(block, [{ key: "access", value: { visibility: "workspace" } }])).toBe(FILE);
  });

  it("adds a key after the settings that come before it", () => {
    expect(editYaml(FILE, [{ key: "owner", value: "sam@acme.com" }])).toBe(
      FILE.replace("calls it\n", "calls it\nowner: sam@acme.com\n"),
    );
    const archived = { by: "maya@acme.com", at: "2026-11-18T14:00:00.000Z" };
    expect(
      editYaml(FILE, [
        { key: "archived", value: archived },
        { key: "locked", value: true },
      ]),
    ).toBe(
      FILE.replace(
        "calls it\n",
        "calls it\nlocked: true\narchived: { by: maya@acme.com, at: 2026-11-18T14:00:00.000Z }\n",
      ),
    );
  });

  it("adds a key to a file that doesn't end with a line break, and ends it with one", () => {
    expect(editYaml("id: a\ntitle: A\nlayout: []", [{ key: "locked", value: true }])).toBe(
      "id: a\ntitle: A\nlocked: true\nlayout: []\n",
    );
    expect(editYaml("id: a\ntitle: A", [{ key: "locked", value: true }])).toBe(
      "id: a\ntitle: A\nlocked: true\n",
    );
  });

  it("removes a key with the comment on its line, and keeps the comments above it", () => {
    const locked = FILE.replace("calls it\n", "calls it\nlocked: true # for the audit\n");
    expect(editYaml(locked, [{ key: "locked", value: undefined }])).toBe(FILE);
    expect(editYaml(FILE, [{ key: "locked", value: undefined }])).toBe(FILE);
    expect(editYaml(FILE, [{ key: "id" }])).toBe(FILE.replace("id: weekly-sales\n", ""));
    expect(editYaml(FILE, [{ key: "layout" }])).toBe(FILE.slice(0, FILE.indexOf("layout:")));
  });

  it("refuses a file that isn't YAML with one top-level key on each line", () => {
    for (const text of ["{ id: a, title: A }\n", "id: a\ntitle: [A\n", "- a\n"]) {
      expect(() => editYaml(text, [{ key: "title", value: "B" }])).toThrow(
        "Dipper can't change title in this file",
      );
    }
  });
});
