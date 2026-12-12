import { describe, expect, it } from "bun:test";
import { assignSlots } from "./slots.ts";

describe("assignSlots", () => {
  it("keeps mapped values in their slots and skips every mapped slot, even for values not shown", () => {
    const slotMap = { Email: 1, "Paid social": 3, Wholesale: 2 };
    expect(assignSlots(["Organic", "Paid social", "Email", "Referral"], slotMap)).toEqual({
      series: [
        { value: "Organic", slot: 4 },
        { value: "Paid social", slot: 3 },
        { value: "Email", slot: 1 },
        { value: "Referral", slot: 5 },
      ],
      unmapped: ["Organic", "Referral"],
    });
  });

  it("sends values past the free slots to Other, and doesn't offer to save them", () => {
    const values = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const { series, unmapped } = assignSlots(values, { j: 8 });
    expect(series.map(({ slot }) => slot)).toEqual([1, 2, 3, 4, 5, 6, 7, "other", "other", 8]);
    expect(unmapped).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("lists a repeated value once", () => {
    expect(assignSlots(["a", "b", "a"], {}).series).toEqual([
      { value: "a", slot: 1 },
      { value: "b", slot: 2 },
    ]);
  });
});
