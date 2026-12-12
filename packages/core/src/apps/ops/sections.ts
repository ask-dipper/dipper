import { COLUMNS, place, smallestSize, type Block } from "@dipper/contracts";

/** A full-width heading changes every row below it by the same amount. Keep other gaps intact. */
export function standardSections(blocks: Block[], sections: ReadonlySet<string>): Block[] {
  const h = smallestSize("section").h;
  const changed = blocks.filter((block) => sections.has(block.id) && block.h !== h);
  if (!changed.length) {
    return blocks;
  }
  // A legacy partial-width section can have neighbors across its rows. Let the grid's
  // normal collision and compaction rules settle each one, including undersized headings.
  if (changed.some((block) => block.w !== COLUMNS)) {
    return changed.reduce((grid, heading) => {
      const current = grid.find((item) => item.id === heading.id) ?? heading;
      return place(grid, { ...current, h });
    }, blocks);
  }
  return blocks.map((block) => {
    const offset = changed.reduce((sum, other) => (other.y < block.y ? sum + h - other.h : sum), 0);
    return { ...block, y: block.y + offset, h: sections.has(block.id) ? h : block.h };
  });
}
