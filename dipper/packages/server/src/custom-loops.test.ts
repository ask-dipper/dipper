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
