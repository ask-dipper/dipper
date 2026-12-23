// The names app.edit's recipes give what they add, each unused where it goes.
import type { DocumentBlock } from "@dipper/contracts";

/** The base name, or the base with the first free number after it. The name is then taken. */
export function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let n = 2; used.has(name); n += 1) {
    name = `${base}_${String(n)}`;
  }
  used.add(name);
  return name;
}

/** A block id no block here has: b1, b2, and so on. */
export function nextBlockId(blocks: readonly DocumentBlock[]): string {
  const used = new Set(blocks.map((block) => block.id));
  let n = blocks.length + 1;
  while (used.has(`b${String(n)}`)) {
    n += 1;
  }
  return `b${String(n)}`;
}
