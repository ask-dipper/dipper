// Where hub.save keeps a hub's apps the person can't see (concept/apps.md#hubs).
import { describe, expect, it } from "vitest";
import { keepHidden } from "./hidden.ts";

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
