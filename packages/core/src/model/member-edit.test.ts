import { expect, it } from "bun:test";
import { setWording, type Wording } from "./member-edit.ts";

const file = (measure: string): string => `# Acme's orders.
cubes:
  - name: orders
    measures:
${measure}
      - name: other # stays
        type: count
`;

const WORDS: Wording = { title: "Orders", description: "Orders placed.", aliases: [] };

it.each<[string, string, Wording, string]>([
  [
    "adds what is missing",
    `      - name: count
        type: count`,
    { ...WORDS, aliases: ["order count"], icon: "box", unlisted: true },
    `      - name: count
        title: Orders
        description: Orders placed.
        type: count
        meta:
          aliases: [order count]
          icon: box
          unlisted: true`,
  ],
  [
    "writes over only what changed",
    `      - name: count
        title: Orders # said by finance
        description: >-
          Orders placed, less those
          cancelled since.
        type: count
        meta: { aliases: [order count], better: higher, icon: box }`,
    { ...WORDS, aliases: ["orders placed"] },
    `      - name: count
        title: Orders # said by finance
        description: Orders placed.
        type: count
        meta: { aliases: [orders placed], better: higher, icon: box }`,
  ],
  [
    "adds a description after the title, and takes out a meta left with nothing",
    `      - name: count
        type: count
        title: All orders
        meta:
          aliases: [order count]
          unlisted: true`,
    { ...WORDS, unlisted: false },
    `      - name: count
        type: count
        title: Orders
        description: Orders placed.`,
  ],
])("sets a metric's wording: %s", (_what, before, wording, after) => {
  expect(setWording(file(before), { cube: "orders", measure: "count" }, wording)).toBe(file(after));
});

it("refuses to reword a metric written on one line", () => {
  const text = file("      - { name: count, type: count }");
  expect(() => setWording(text, { cube: "orders", measure: "count" }, WORDS)).toThrow(
    "on one line. Edit it in the model by hand.",
  );
});
