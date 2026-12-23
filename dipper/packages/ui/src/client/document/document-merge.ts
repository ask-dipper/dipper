// Puts together two changes of one document that were made apart: the person's, and what the server
// has by now, each read against the blocks both started from.
import type { DocumentBlock } from "@dipper/core/browser";
import { Value } from "typebox/value";
import { isBlankText } from "./document-edits.ts";

type Blocks = readonly DocumentBlock[];

export const byId = (blocks: Blocks): ReadonlyMap<string, DocumentBlock> =>
  new Map(blocks.map((block) => [block.id, block]));

/** The words in a block: its text, or a component's commentary. */
export function wordsOf(block: DocumentBlock): string | undefined {
  return block.type === "component" ? block.aside : "text" in block ? block.text : undefined;
}

/** The block with other words. */
export function withWords(block: DocumentBlock, words: string | undefined): DocumentBlock {
  if (block.type === "divider") {
    return block;
  }
  if (block.type === "component") {
    const { aside: _aside, ...bare } = block;
    return words === undefined ? bare : { ...bare, aside: words };
  }
  return { ...block, text: words ?? "" };
}

/** Whether two blocks differ in their words at most. */
export const sameShape = (a: DocumentBlock, b: DocumentBlock): boolean =>
  Value.Equal(withWords(a, ""), withWords(b, ""));

/** How many characters two strings share at the start, and at the end of what is left. */
function shared(a: string, b: string): { head: number; tail: number } {
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) {
    head += 1;
  }
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail += 1;
  }
  return { head, tail };
}

/**
 * Makes in `theirs` the edit that turned `base` into `mine`. Where both changed the same words, mine
 * stay whole, as words that come twice are better than words lost.
 */
export function editAgain(theirs: string, base: string, mine: string): string {
  const edit = shared(base, mine);
  const kept = shared(base, theirs);
  const typed = mine.slice(edit.head, mine.length - edit.tail);
  const end = base.length - edit.tail;
  if (end <= kept.head) {
    return theirs.slice(0, edit.head) + typed + theirs.slice(end);
  }
  if (edit.head >= base.length - kept.tail) {
    const moved = theirs.length - base.length;
    return theirs.slice(0, edit.head + moved) + typed + theirs.slice(end + moved);
  }
  return mine;
}

interface MergeOptions {
  /** Puts only the words typed since `base` in the server's, where mine otherwise win whole. */
  readonly onlyEdits: boolean;
}

function mergeBlock(
  theirs: DocumentBlock,
  base: DocumentBlock | undefined,
  mine: DocumentBlock,
  { onlyEdits }: MergeOptions,
): DocumentBlock {
  if (base === undefined) {
    return mine;
  }
  const shape = sameShape(base, mine) ? theirs : mine;
  const [now, was, typed] = [wordsOf(theirs), wordsOf(base), wordsOf(mine)];
  if (typed === was) {
    return withWords(shape, now);
  }
  return withWords(
    shape,
    onlyEdits && typed !== undefined ? editAgain(now ?? "", was ?? "", typed) : typed,
  );
}

/** Whether the blocks that both lists have come in another order. */
function reordered(a: Blocks, b: Blocks): boolean {
  const [inA, inB] = [byId(a), byId(b)];
  const order = a.filter(({ id }) => inB.has(id));
  return b.filter(({ id }) => inA.has(id)).some(({ id }, index) => id !== order[index]?.id);
}

/** The server's blocks with the changes that turned `base` into `mine`. */
export function mergeBlocks(
  server: Blocks,
  base: Blocks,
  mine: Blocks,
  options: MergeOptions = { onlyEdits: false },
): DocumentBlock[] {
  const [theirs, before, local] = [byId(server), byId(base), byId(mine)];
  const [lead, rest] = reordered(base, mine) ? [mine, server] : [server, mine];
  const ids = lead.map(({ id }) => id);
  const placed = new Set(ids);
  for (const [index, { id }] of rest.entries()) {
    if (!placed.has(id)) {
      ids.splice(ids.indexOf(rest[index - 1]?.id ?? "") + 1, 0, id);
      placed.add(id);
    }
  }
  return ids.flatMap((id) => {
    const [their, was, my] = [theirs.get(id), before.get(id), local.get(id)];
    if (their !== undefined && my !== undefined) {
      return [mergeBlock(their, was, my, options)];
    }
    if (their !== undefined) {
      // Someone else's new block, or one that the person removed.
      return was === undefined ? [their] : [];
    }
    if (my === undefined || (base.length === 0 && isBlankText(my))) {
      return []; // The blank paragraph that an empty page opens on is not a block of its own.
    }
    // The person's new block, or one removed under words they typed since.
    return was === undefined || wordsOf(was) !== wordsOf(my) ? [my] : [];
  });
}
