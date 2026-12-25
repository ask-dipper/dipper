// The kernel knows nothing of what is built on it. It takes its tasks, people and clock as
// arguments, and of the rest of core it may use only the database's types and helpers.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "bun:test";

const files = readdirSync(import.meta.dirname).filter((name) => !name.endsWith(".test.ts"));

it("imports nothing from the rest of core but its database helpers", () => {
  const outside = files.flatMap((name) => {
    const code = readFileSync(join(import.meta.dirname, name), "utf8");
    return [...code.matchAll(/(?:from|import)\s*\(?\s*"(\.\.[^"]*|@dipper[^"]*)"/gu)].map(
      ([, path]) => `${name}: ${String(path)}`,
    );
  });
  expect(outside).toEqual(["sql.ts: ../db/sql.ts"]);
});

it("names no task", () => {
  for (const name of files) {
    const code = readFileSync(join(import.meta.dirname, name), "utf8");
    expect([name, /"(?:command|function|skill):/u.exec(code)]).toEqual([name, null]);
  }
});
