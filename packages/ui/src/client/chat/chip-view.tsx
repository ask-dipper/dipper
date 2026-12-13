// A chip inside the ask box (concept/chat.md#mentions), and what each kind of chip is sent and
// copied as. A metric chip shows its words, a skill's chip the mark a sent message shows it by,
// and every other chip the icon of what it names, then @ and its title. The editor draws it with
// React, so the icon reads the apps, hubs, and metrics the chat loaded.
import { mentionName, mentionTag, type MentionKind } from "@dipper/core/browser";
import type { Node } from "@tiptap/pm/model";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { MentionIcon } from "./mention-icon.tsx";
import { tagOf } from "./names.ts";
import { CHIP_CLASS } from "./chip-class.ts";
import { runSkill } from "./skills.ts";

/** A metric chip's look: its words as typed, with its definition on hover. */
const METRIC_CHIP_CLASS = "cursor-help rounded-md bg-sunken px-1 py-0.5";

/** What a chip can name: a mention's kind, or a skill to run. */
export type ChipKind = MentionKind | "skill";

/** What differs between kinds of chip. */
interface ChipRow {
  /** The chip in the question sent. */
  readonly sent: (id: string, words: string) => string;
  /** The chip as text, when it is copied. */
  readonly copied: (id: string, words: string) => string;
  /** The attribute that finds the chip on the page. */
  readonly data: (id: string) => Record<string, string>;
}

/** An app's, a hub's, or a page's chip, found by a name such as app:weekly-sales. */
const place = (kind: "app" | "hub" | "page" | "note" | "context"): ChipRow => ({
  sent: (id, words) => mentionTag({ kind, id, words }),
  copied: (_id, words) => `@${words}`,
  data: (id) => ({ "data-mention": mentionName({ kind, id }) }),
});

export const CHIP_KINDS: Readonly<Record<ChipKind, ChipRow>> = {
  metric: {
    sent: (id, words) => tagOf(words, id),
    copied: (_id, words) => words,
    data: (id) => ({ "data-metric": id }),
  },
  component: {
    sent: (id, words) => mentionTag({ kind: "component", id, words }),
    copied: (_id, words) => `@${words}`,
    data: (id) => ({ "data-component": id }),
  },
  app: place("app"),
  note: place("note"),
  context: place("context"),
  hub: place("hub"),
  page: place("page"),
  skill: {
    sent: (id) => runSkill(id),
    copied: (id) => runSkill(id),
    data: (id) => ({ "data-skill": id }),
  },
};

const isChipKind = (kind: unknown): kind is ChipKind =>
  typeof kind === "string" && Object.hasOwn(CHIP_KINDS, kind);

/** A chip's kind, if it is one the box knows, its ID, and its words. */
export function chipOf(node: Node): { kind: ChipKind | undefined; id: string; words: string } {
  const { kind, id, label }: { kind?: unknown; id?: unknown; label?: unknown } = node.attrs;
  return {
    kind: node.type.name === "mention" && isChipKind(kind) ? kind : undefined,
    id: typeof id === "string" ? id : "",
    words: typeof label === "string" ? label : "",
  };
}

/** What the chip shows: its words, with the mark of what it names. */
function Face({ kind, id, words }: ReturnType<typeof chipOf>): ReactNode {
  switch (kind) {
    case undefined:
    case "metric":
      return words;
    case "skill":
      return (
        <>
          <SparklesIcon aria-hidden className="mr-1 inline size-3.5 align-[-2px] text-fg-3" />
          {words}
        </>
      );
    case "context":
    case "note":
    case "component":
    case "app":
    case "hub":
    case "page":
      return (
        <>
          <MentionIcon kind={kind} id={id} className="mr-1 size-3.5" />@{words}
        </>
      );
  }
}

export function ChipView({ node }: NodeViewProps): ReactNode {
  const chip = chipOf(node);
  return (
    <NodeViewWrapper
      as="span"
      className={chip.kind === "metric" ? METRIC_CHIP_CLASS : CHIP_CLASS}
      title={chip.kind === "skill" ? `/${chip.id}` : undefined}
    >
      <Face {...chip} />
    </NodeViewWrapper>
  );
}
