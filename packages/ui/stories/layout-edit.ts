import { blocksOf, place, placedBy, withBlocks, type Component } from "@dipper/core/browser";
import { updated } from "../src/client/components/edit/ahead.ts";
import type { SendOp } from "../src/client/data/app-edit.ts";
function addCard(
  cards: Component[],
  component: Component,
  at: Partial<NonNullable<Component["at"]>>,
): Component[] {
  const { x = 0, y = 0, w = 12, h = 8 } = at;
  return withBlocks(
    [...cards, component],
    place(blocksOf(cards), { id: component.id, x, y, w, h }),
  );
}
export function apply(cards: Component[], op: Parameters<SendOp>[0]): Component[] {
  if (op.op === "component.add" && op.at) {
    return addCard(cards, op.component, op.at);
  }
  if (op.op === "layout.move" || op.op === "layout.resize") {
    return withBlocks(cards, placedBy(blocksOf(cards), op) ?? []);
  }
  if (op.op === "component.remove") {
    const rest = cards.filter((card) => card.id !== op.id);
    const blocks = blocksOf(rest);
    const first = blocks[0];
    return first ? withBlocks(rest, place(blocks, first)) : rest;
  }
  if (op.op !== "component.update") {
    return cards;
  }
  return change(cards, op.id, op.set);
}
function change(cards: Component[], id: string, set: Record<string, unknown>): Component[] {
  const next = cards.map((card) => (card.id === id ? updated(card, set) : card));
  const block = blocksOf(next).find((item) => item.id === id);
  if (block && set["sparkline"] === true && block.h < 11) {
    return withBlocks(next, place(blocksOf(next), { ...block, h: 11 }));
  }
  return next;
}
