// Storybook only. Days are offsets from the date used throughout the Acme stories.
import Type, { type Static } from "typebox";
import { formatDay } from "../data/format.ts";
import { daily, net } from "./context-trading.ts";
import { APPS_NOW } from "../../../stories/sample.ts";

export const templates = {
  Observation: "## What happened\n\n\n## How to check it\n\n",
  Decision: "## Decision\n\n\n## Why\n\n\n## Alternatives considered\n\n",
  Convention: "## Rule\n\n\n## Exceptions\n\n",
  Preference: "I prefer ",
  Reference: "## Background\n\n\n## Sources\n\n",
  Instruction: "## When to use this\n\n\n## Steps\n\n1. ",
  Checklist: "## Definition of done\n\n- [ ] ",
  Note: "",
};
const Check = Type.Object({ day: Type.Number(), evidence: Type.String(), revision: Type.Number() });
const Note = Type.Object({
  id: Type.String(),
  title: Type.String(),
  body: Type.String(),
  type: Type.String(),
  home: Type.String(),
  links: Type.Array(Type.String()),
  personal: Type.Boolean(),
  always: Type.Boolean(),
  author: Type.String(),
  created: Type.Number(),
  updated: Type.Number(),
  days: Type.Number({ minimum: 1, maximum: 180 }),
  onChange: Type.Boolean(),
  check: Type.Optional(Check),
  dispute: Type.Optional(Type.String()),
  suggested: Type.Optional(Type.Boolean()),
  history: Type.Array(Type.String()),
});
export const Notebook = Type.Object({
  day: Type.Number(),
  lead: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  notes: Type.Array(Note),
  changes: Type.Record(Type.String(), Type.Number()),
});
export type Notebook = Static<typeof Notebook>;
export type Note = Static<typeof Note>;
export const date = (day: number): string =>
  formatDay(new Date(APPS_NOW.getTime() + day * 86400000).toISOString().slice(0, 10));
export function blank(home: string, day: number): Note {
  return {
    id: "",
    title: "",
    body: "",
    type: "Note",
    home,
    personal: home === "",
    always: false,
    links: [],
    author: "Maya Chen",
    created: day,
    updated: day,
    days: 90,
    onChange: home !== "",
    history: [],
  };
}
function sample(home: string, fields: Partial<Note>): Note {
  return { ...blank(home, -8), personal: false, author: "Priya", ...fields };
}
export const refundDecision = sample(net.id, {
  id: "refund-policy",
  type: "Decision",
  title: "Why refunds use processing day",
  body: "Finance reconciles refunds against the payout ledger. Using the processing date keeps earlier daily reports from changing when a customer returns an order.",
  links: [daily.id, "brief"],
  always: true,
  check: {
    day: -3,
    revision: 0,
    evidence: "Priya matched October’s daily totals with the payout ledger.",
  },
});
export const exampleBook: Notebook = {
  day: 0,
  changes: {},
  notes: [
    sample("shopify", {
      id: "refunds",
      type: "Observation",
      title: "Refunds can arrive late",
      body: "A refund can reach Shopify **two days after the order**. Comparing orders and refunds by order date can make the daily numbers look wrong.\n\n## How to check it\n\nCompare the refund’s processing date with the original order date. Check the next two loads before reporting a discrepancy.",
      always: true,
      days: 30,
      links: ["shopify-sales", "app:returns", "reconcile"],
      created: -48,
      updated: -42,
      check: {
        day: -35,
        revision: 0,
        evidence: "Priya matched three refunds against the September payout.",
      },
    }),
    refundDecision,
    sample("stock", {
      id: "window",
      type: "Decision",
      title: "Why we use 28 days of sales",
      body: "Use four full weeks of sales when estimating days of cover. A seven-day window made us over-order after a promotion.\n\n## Exception\n\nReview new products by hand until they have four weeks of sales.",
      author: "Maya Chen",
      always: true,
      links: ["cover", "app:inventory-cover", "buy", "shopify"],
      check: { day: -4, revision: 0, evidence: "Maya confirmed the policy with Buying." },
    }),
    sample("", {
      id: "reconcile",
      type: "Convention",
      title: "Monday reconciliation",
      body: "Compare Shopify payouts with the weekly report on Monday **after the second load**. Record any unresolved differences in the finance review.",
      links: ["shopify", "sales"],
      created: -30,
      days: 180,
      check: { day: -7, revision: 0, evidence: "Reviewed with Finance." },
    }),
    sample("sales", {
      id: "channels",
      type: "Decision",
      title: "Wholesale in weekly trading",
      body: "Include wholesale in weekly trading. Keep it separate from online sales in the channel breakdown.",
      links: ["trade", "reconcile"],
      dispute:
        "The latest finance brief says online only. Confirm the audience with the report owner.",
    }),
    sample("shopify", {
      id: "location",
      type: "Reference",
      title: "Inventory locations",
      body: "Brooklyn and Queens both ship customer orders. Exclude the sample room from the available stock calculation.",
      links: ["stock"],
      check: {
        day: -2,
        revision: 0,
        evidence: "Maya checked the list against the warehouse register.",
      },
    }),
    sample("", {
      id: "summary",
      type: "Preference",
      personal: true,
      always: true,
      title: "Lead with exceptions",
      author: "Maya Chen",
      body: "Start my trading summary with channels that missed target. Give me the detail after that.",
      links: ["sales"],
      days: 180,
      check: { day: -6, revision: 0, evidence: "Confirmed by Maya." },
    }),
    sample("low", {
      id: "threshold",
      type: "Instruction",
      title: "Check inbound stock first",
      body: "Check the delivery calendar before asking a supplier to expedite a purchase order.",
      links: ["stock", "buy"],
    }),
    sample("", {
      id: "preference",
      type: "Preference",
      personal: true,
      suggested: true,
      title: "Compare with last year",
      body: "Show the same week last year alongside the previous week in my trading summaries.",
      author: "Dipper",
      always: true,
      links: ["sales"],
      days: 180,
      created: 0,
      updated: 0,
    }),
  ],
};
export function stateOf(note: Note, book: Notebook): string {
  if (note.suggested === true) {
    return "Suggested";
  }
  if (note.dispute !== undefined) {
    return "Disputed";
  }
  if (!note.check) {
    return "Unverified";
  }
  if (changed(note, book) || book.day >= note.check.day + note.days) {
    return "Stale";
  }
  return "Verified";
}
export function changed(note: Note, book: Notebook): boolean {
  return (
    note.onChange &&
    note.check !== undefined &&
    note.check.revision !== (book.changes[note.home] ?? 0)
  );
}
export function log(note: Note, book: Notebook, event: string): Note {
  return { ...note, history: [`${date(book.day)} · Maya Chen · ${event}`, ...note.history] };
}
