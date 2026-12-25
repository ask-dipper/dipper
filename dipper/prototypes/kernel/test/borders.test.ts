// What each part may know. The kernel knows nothing above it, and only a connector knows its system.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const ALLOWED: Record<string, readonly string[]> = {
  kernel: [],
  layers: ["kernel", "time.ts"],
  tasks: ["kernel"],
  "connectors/shopify": ["kernel", "time.ts"],
  "connectors/klaviyo": ["kernel"],
  "connectors/stock": ["kernel", "connectors/supplier"],
  "connectors/supplier": [],
  "connectors/ads": ["connectors/luck.ts"],
  "connectors/sales": ["connectors/luck.ts"],
  "connectors/desk": ["kernel"],
  "connectors/orders": ["kernel"],
  "business/support": ["kernel", "layers", "tasks", "connectors/desk", "connectors/orders"],
  "business/reorder": ["kernel", "layers", "tasks", "connectors/stock", "connectors/supplier"],
  "business/budget": ["kernel", "layers", "tasks", "connectors/ads", "connectors/sales"],
};
const files = (folder: string): string[] =>
  readdirSync(resolve(ROOT, folder)).filter((name) => name.endsWith(".ts")).map((name) => `${folder}/${name}`);

for (const [folder, allowed] of Object.entries(ALLOWED)) {
  test(`${folder} imports only ${["itself", ...allowed].join(", ")}`, () => {
    for (const file of files(folder)) {
      for (const [, from = ""] of readFileSync(resolve(ROOT, file), "utf8").matchAll(/from "(\.[^"]+)"/g)) {
        const to = relative(ROOT, resolve(ROOT, dirname(file), from));
        assert.ok([folder, ...allowed].some((each) => to === each || to.startsWith(`${each}/`)), `${file} imports ${to}`);
      }
    }
  });
}

test("the kernel and what is built on it never name an outside system or another task", () => {
  for (const file of files("kernel")) {
    assert.doesNotMatch(readFileSync(resolve(ROOT, file), "utf8"), /shopify|klaviyo|python|"workflow|"routine|message\.send|spend|stock|supplier|finance|reorder|budget|campaign|undo\b|refund|customer|conversation|agent\.run/i, file);
  }
  for (const file of [...files("layers"), ...files("tasks")]) {
    assert.doesNotMatch(readFileSync(resolve(ROOT, file), "utf8"), /shopify|klaviyo|stock|supplier|reorder|budget|campaign|refund|conversation/i, file);
  }
});
