import { expect, it } from "bun:test";
import { markdownPreview } from "./markdown-preview.ts";

it.each([
  ["# Who Acme is (read 2026-12-27)\n\n- Sells apparel.", "Who Acme is (read 2026-12-27)"],
  [
    "- **Origin:** a market stall.\n- See [the site](https://acme.com).",
    "Origin: a market stall. See the site.",
  ],
  [
    "Orders fell.\n\n1. Two stockists *left*.\n2. One `came_back`.",
    "Orders fell. Two stockists left. One came_back.",
  ],
  ["<!-- For editors. -->\nAcme sells apparel.", "Acme sells apparel."],
  [
    "Uses net_sales_usd, not gross_sales, at 2 * 3 * 4.",
    "Uses net_sales_usd, not gross_sales, at 2 * 3 * 4.",
  ],
])("shows %j in a list without its marks", (text, shown) => {
  expect(markdownPreview(text)).toBe(shown);
});
