// Which typed words become metric tags (concept/chat.md#metric-names-while-typing).
import { expect, it } from "bun:test";
import type { Metric } from "@dipper/core/browser";
import { taggedIn, vocabularyOf, withTags } from "./names.ts";

const ORDERS: Metric = {
  name: "orders.count",
  icon: "hash",
  title: "Orders",
  aliases: [],
  splitBy: [],
  targets: [],
  apps: [],
};
const vocabulary = vocabularyOf([ORDERS]);
const sent = (text: string) => withTags(text, taggedIn(text, vocabulary, new Map()));

it("tags a metric's name, also at the end of a sentence", () => {
  expect(sent("Show orders. Then stop")).toBe("Show [orders](metric:orders.count). Then stop");
});

it("leaves the name of a model, a column, or a file as it was typed", () => {
  for (const text of ["Check fct_orders__daily", "Read orders_total", "Open marts/orders.sql"]) {
    expect(sent(text)).toBe(text);
  }
});
