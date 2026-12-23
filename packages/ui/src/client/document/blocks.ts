// Pure helpers for document apps: block IDs, section grouping for outlines and Present mode,
// numbered list ordinals, natural component heights, and block duplication.
import type { Component, DocumentBlock, DocumentHeadingLevel } from "@dipper/core/browser";

/** A logical section of a document: an optional heading and the blocks beneath it. */
export interface DocumentSection {
  readonly title: string;
  readonly blocks: readonly DocumentBlock[];
}

export interface OutlineEntry {
  readonly id: string;
  readonly title: string;
  readonly level: DocumentHeadingLevel;
}

/** Whether a block carries editable inline prose text. */
export function isEditableTextBlock(
  block: DocumentBlock,
): block is Extract<DocumentBlock, { type: "text" | "heading" | "bullet" | "numbered" }> {
  return (
    block.type === "text" ||
    block.type === "heading" ||
    block.type === "bullet" ||
    block.type === "numbered"
  );
}

/** Whether the document is one empty paragraph, as a new one is. */
export function isSingleBlankText(blocks: readonly DocumentBlock[]): boolean {
  const first = blocks[0];
  return blocks.length === 1 && first?.type === "text" && first.text === "";
}

/** 1-based ordinal for a `numbered` block by counting consecutive preceding numbered blocks. */
export function numberedIndexAt(blocks: readonly DocumentBlock[], index: number): number {
  let count = 1;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (blocks[i]?.type !== "numbered") {
      break;
    }
    count += 1;
  }
  return count;
}

function componentToMarkdown(block: Extract<DocumentBlock, { type: "component" }>): string {
  const title = block.component.title ?? block.component.id;
  return block.aside !== undefined && block.aside !== ""
    ? `[${title}]\n${block.aside}`
    : `[${title}]`;
}

function blockToMarkdown(
  block: DocumentBlock,
  blocks: readonly DocumentBlock[],
  index: number,
): string {
  switch (block.type) {
    case "heading":
      return `${"#".repeat(block.level ?? 2)} ${block.text}`;
    case "bullet":
      return `- ${block.text}`;
    case "numbered":
      return `${String(numberedIndexAt(blocks, index))}. ${block.text}`;
    case "divider":
      return "---";
    case "component":
      return componentToMarkdown(block);
    case "text":
      return block.text;
  }
}

/** Serializes document blocks to clean Markdown for clipboard copy when all blocks are selected. */
export function blocksToMarkdown(blocks: readonly DocumentBlock[]): string {
  let out = "";
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block === undefined) {
      continue;
    }
    if (i > 0) {
      const prev = blocks[i - 1];
      const sameList =
        prev !== undefined &&
        prev.type === block.type &&
        (block.type === "bullet" || block.type === "numbered");
      out += sameList ? "\n" : "\n\n";
    }
    out += blockToMarkdown(block, blocks, i);
  }
  return out;
}

/** Generates a unique Name-compliant block id (`b1`, `b2`, ...) unused by existing blocks. */
export function nextBlockId(blocks: readonly DocumentBlock[]): string {
  const used = new Set(blocks.map((block) => block.id));
  let n = blocks.length + 1;
  while (used.has(`b${String(n)}`)) {
    n += 1;
  }
  return `b${String(n)}`;
}

/** `base`, or `base` with the first number after it (`base_2`, `base_3`, ...) that nothing has taken. */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  let name = base;
  for (let n = 2; taken.has(name); n += 1) {
    name = `${base}_${String(n)}`;
  }
  return name;
}

/** Creates an independent copy of a block with fresh unique IDs. */
export function duplicateBlock(
  block: DocumentBlock,
  blocks: readonly DocumentBlock[],
): DocumentBlock {
  const id = nextBlockId(blocks);
  if (block.type === "component") {
    const taken = new Set(
      blocks.flatMap((item) => (item.type === "component" ? [item.component.id] : [])),
    );
    return {
      ...block,
      id,
      component: { ...block.component, id: freeName(block.component.id, taken) },
    };
  }
  return { ...block, id };
}

function trimTrailingDividers(blocks: DocumentBlock[]): DocumentBlock[] {
  const end = blocks.slice();
  while (end.at(-1)?.type === "divider") {
    end.pop();
  }
  return end;
}

/**
 * Groups blocks into presentation sections split on top-level `heading` blocks (H1/H2), keeping
 * H3 subheadings inside their parent slide and trimming trailing dividers above slide navigation.
 */
export function sectionsOf(
  blocks: readonly DocumentBlock[],
  fallbackTitle: string,
): DocumentSection[] {
  const sections: { title: string; blocks: DocumentBlock[] }[] = [];
  let current: { title: string; blocks: DocumentBlock[] } | undefined;

  for (const block of blocks) {
    if (block.type === "heading" && (block.level ?? 2) <= 2) {
      current = { title: block.text.trim() || "Untitled section", blocks: [block] };
      sections.push(current);
      continue;
    }
    if (current === undefined) {
      current = { title: fallbackTitle || "Overview", blocks: [] };
      sections.push(current);
    }
    current.blocks.push(block);
  }
  return sections
    .map((section) => ({ ...section, blocks: trimTrailingDividers(section.blocks) }))
    .filter((section) => section.blocks.length > 0);
}

/** Headings for the document's section outline rail. */
export function outlineOf(blocks: readonly DocumentBlock[]): OutlineEntry[] {
  return blocks.flatMap((block) =>
    block.type === "heading"
      ? [{ id: block.id, title: block.text.trim() || "Untitled section", level: block.level ?? 2 }]
      : [],
  );
}

const BASE_HEIGHTS: Readonly<Record<Component["type"], number | undefined>> = {
  markdown: undefined,
  dynamic_summary: undefined,
  kpi: 156,
  driver_tree: 480,
  section: 56,
  area: 380,
  bar: 380,
  combo: 380,
  line: 380,
  map: 420,
  sankey: 380,
  scatter: 380,
  stacked_area: 380,
  stacked_bar: 380,
  table: undefined,
};

/** Natural pixel height for a governed component inside a document's reading column. */
export function componentHeight(component: Component): number | undefined {
  if ("sparkline" in component && component.sparkline !== false) {
    return 204;
  }
  return BASE_HEIGHTS[component.type];
}
