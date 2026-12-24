import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { guardLoops } from "./custom-loops.ts";
import { LOOP_GUARD } from "./custom-packages.ts";

const Loaded = Type.Object({ default: Type.Unknown() });

/** What a module exports by default, once it has run. */
async function valueOf(code: string): Promise<unknown> {
  const folder = await mkdtemp(join(tmpdir(), "dipper-loops-"));
  // Gives up after 200 looks at the clock, so a loop that never ends fails fast.
  await writeFile(
    join(folder, "guard.ts"),
    `export const loopGuard = (where) => {
      let looks = 0;
      return () => { looks += 1; if (looks > 200) throw new Error(where); return 2; };
    };`,
  );
  const file = join(folder, "code.tsx");
  await writeFile(file, code.replace(LOOP_GUARD, "./guard.ts"));
  const loaded: unknown = await import(file);
  return Value.Parse(Loaded, loaded).default;
}

const guarded = (code: string): string => guardLoops(code, "index.tsx") ?? "unchanged";

it("keeps what every kind of loop does", async () => {
  const code = `
const out: unknown[] = [];
for (let i = 0; i < 3; i++) out.push(i);
for (let i = 0, n = 40; i < n; i++) { if (i % 2) continue; if (i > 30) break; out.push(i); }
for (const x of [1, 2]) for (const y of [3, 4]) out.push(x * y);
for (const key in { a: 1, b: 2 }) out.push(key)
let a = 0
while (a < 3) a++
do a += 2; while (a < 9)
do { a -= 1 } while (a > 5)
out.push(a)
outer: for (const x of [1, 2, 3]) { for (const y of [1, 2, 3]) { if (y === 2) continue outer; if (x === 3) break outer; out.push([x, y]); } }
one: two: while (true) { while (true) { break one; } }
if (a) for (const x of [7]) out.push(x); else out.push("else");
if (!a) while (true); else out.push("else");
for (;;) { out.push("once"); break; }
let tail = 0; for (; tail < 5; tail++);
const fns: (() => number)[] = [];
for (let i = 0; i < 3; i++) fns.push(() => i);
out.push(tail, fns.map((fn) => fn()));
switch (a) { case 5: for (const x of [8]) out.push(x); break; default: out.push("no"); }
const arrow = (n: number) => { let sum = 0; for (let i = 0; i < n; i++) sum += i; return sum; };
out.push(arrow(500 - 400));
export default JSON.stringify(out);
`;
  const changed = guarded(code);
  expect(changed.match(/__dipperGuard\d+;/gu)?.length).toBe(19);
  expect(await valueOf(changed)).toEqual(await valueOf(code));
});

it("ends a loop of any kind that never does, and names its line", async () => {
  const loops = [
    "for (;;);",
    "while (true) x++;",
    "do x++; while (true)",
    "again: for (;;) { for (const y of [1]) continue again; }",
    "for (const y of (function* () { while (true) yield 1; })()) x += y;",
    "while (true) { try { while (true) x++; } catch { x = 0; } }",
  ];
  for (const loop of loops) {
    const code = `let x = 0;\nlet said: unknown;\ntry {\n  ${loop}\n} catch (error) { said = String(error); }\nexport default said;`;
    expect([loop, await valueOf(guarded(code))]).toEqual([loop, "Error: index.tsx:4"]);
  }
});

it("guards a loop that awaits or yields, since neither has to give the browser a turn", async () => {
  for (const code of [
    "async function f() { while (true) { if (never) await g(); } }",
    "async function f() { for await (const x of y) h(x); }",
    "function* f() { while (true) yield 1; }",
  ]) {
    expect(guarded(code)).toContain("__dipperLoop(");
  }
  const code = `
async function* count() { for (let i = 0; ; i++) { await null; yield i; } }
const out: number[] = [];
for await (const i of count()) { if (i > 40) break; out.push(i); }
export default out;
`;
  expect(await valueOf(guarded(code))).toEqual(await valueOf(code));
});

it("changes nothing in code without a loop, or that doesn't parse", () => {
  expect(guarded("export default 1;")).toBe("unchanged");
  expect(guarded("while (true {")).toBe("unchanged");
});

it("keeps every line where it was", () => {
  const code = "const a = 1;\nfor (;;)\n  // why\n  b();\nconst c = <p>{a}</p>;";
  const lines = guarded(code).split("\n");
  expect(lines.length).toBe(6);
  expect(lines[3]).toContain("b();");
  expect(lines[4]).toBe("const c = <p>{a}</p>;");
});
