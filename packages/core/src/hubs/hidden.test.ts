// Where hub.save keeps a hub's apps the person can't see (concept/apps.md#hubs).
import { describe, expect, it } from "bun:test";
import { hiddenProblems, keepHidden } from "./hidden.ts";
import type { Hub, HubFilter } from "./schema.ts";

const ADS = { app: "ads", inputs: { range: "period" } };

describe("keepHidden", () => {
  it("keeps each hidden app after the app it followed, or first", () => {
    const stored = ["mail", "sales", ADS, "costs", "web"];
    const hidden = new Set(["mail", "ads", "web"]);
    expect(keepHidden(stored, hidden, ["costs", "sales", "new"])).toEqual([
      "mail",
      "costs",
      "web",
      "sales",
      ADS,
      "new",
    ]);
  });

  it("puts a hidden app after the one before, when the app it followed is gone", () => {
    expect(keepHidden(["sales", "costs", "ads"], new Set(["ads"]), ["sales"])).toEqual([
      "sales",
      "ads",
    ]);
    expect(keepHidden(["costs", "ads"], new Set(["ads"]), ["sales"])).toEqual(["ads", "sales"]);
  });

  it("changes nothing when no app is hidden", () => {
    expect(keepHidden(["sales", "ads"], new Set(), ["ads"])).toEqual(["ads"]);
  });
});

describe("hiddenProblems", () => {
  const range: HubFilter = { type: "date_range" };
  const region: HubFilter = { type: "select", options: ["east"] };
  const stored: Hub = {
    id: "revenue",
    title: "Revenue",
    apps: ["sales"],
    filters: { range, region },
  };

  it("refuses reordering the filters while the hub holds a hidden app", () => {
    const saved = { ...stored, filters: { region, range } };
    expect(hiddenProblems({ stored, saved, hidden: new Set(["ads"]) })).toHaveLength(1);
    expect(hiddenProblems({ stored, saved, hidden: new Set() })).toEqual([]);
    expect(hiddenProblems({ stored, saved: stored, hidden: new Set(["ads"]) })).toEqual([]);
  });
});
