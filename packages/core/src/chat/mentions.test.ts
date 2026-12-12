import { describe, expect, it } from "bun:test";
import { TOP_PAGES } from "../web/view.ts";
import {
  MENTION_PAGES,
  mentionName,
  mentionNamed,
  mentionPath,
  mentionsIn,
  mentionTag,
  withoutTags,
} from "./mentions.ts";

describe("mentions", () => {
  it("reads each kind of tag, with hyphens and dots in IDs", () => {
    const text =
      "Open [Weekly sales](app:weekly-sales) in [Sales](hub:sales), [net revenue](metric:sales.net_revenue), [Data health](page:data-health), [By week](component:by_week)";
    expect(mentionsIn(text)).toEqual([
      { words: "Weekly sales", kind: "app", id: "weekly-sales" },
      { words: "Sales", kind: "hub", id: "sales" },
      { words: "net revenue", kind: "metric", id: "sales.net_revenue" },
      { words: "Data health", kind: "page", id: "data-health" },
      { words: "By week", kind: "component", id: "by_week" },
    ]);
  });

  it("skips links of other kinds", () => {
    expect(mentionsIn("[x](https://example.com) [y](person:sam)")).toEqual([]);
  });

  it("writes a tag whose words can't end it early", () => {
    const tag = mentionTag({ words: "Sales (new]", kind: "app", id: "sales-new" });
    expect(tag).toBe("[Sales new](app:sales-new)");
    expect(mentionsIn(tag)).toEqual([{ words: "Sales new", kind: "app", id: "sales-new" }]);
  });

  it("reads a text as the person does", () => {
    expect(withoutTags("Make [Weekly sales](app:weekly-sales) blue")).toBe(
      "Make Weekly sales blue",
    );
  });

  it("leads an app's, a hub's, or a page's mention to its page", () => {
    expect(mentionPath({ kind: "app", id: "weekly-sales" })).toBe("/apps/weekly-sales");
    expect(mentionPath({ kind: "hub", id: "sales" })).toBe("/hubs/sales");
    expect(mentionPath({ kind: "page", id: "data-health" })).toBe("/data-health");
    expect(mentionPath({ kind: "page", id: "nowhere" })).toBeUndefined();
    expect(mentionPath({ kind: "metric", id: "sales.net_revenue" })).toBeUndefined();
  });

  it("exposes every top-level page in MENTION_PAGES and resolves its path", () => {
    expect(MENTION_PAGES.map(({ id, title }) => ({ id, title }))).toEqual(
      TOP_PAGES.map(({ id, title }) => ({ id, title })),
    );
    for (const page of TOP_PAGES) {
      expect(mentionPath({ kind: "page", id: page.id })).toBe(page.path);
    }
  });

  it("names a mention in one word and reads it back, and reads no kind a tag can't name", () => {
    expect(mentionName({ kind: "app", id: "weekly-sales" })).toBe("app:weekly-sales");
    expect(mentionNamed("app:weekly-sales")).toEqual({ kind: "app", id: "weekly-sales" });
    expect(mentionNamed("page:data-health")).toEqual({ kind: "page", id: "data-health" });
    expect(mentionNamed("value:q3f9a1/0/sales.net_revenue")).toBeUndefined();
    expect(mentionNamed("weekly-sales")).toBeUndefined();
  });
});
