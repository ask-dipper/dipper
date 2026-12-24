// Document apps (concept/documents.md): an ordered list of prose, heading, divider, and governed
// component blocks inside an app file.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Component } from "./kinds/index.ts";
import { Name } from "./kinds/parts.ts";

export const MAX_DOCUMENT_BLOCKS = 200;
export const MAX_BLOCK_TEXT = 20_000;
const MAX_HEADING_TEXT = 240;

const DocumentTextBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("text"),
    text: Type.String({
      maxLength: MAX_BLOCK_TEXT,
      description:
        "Markdown paragraph text. Supports inline emphasis; external images are not drawn.",
    }),
  },
  strict,
);

const DocumentHeadingLevel = Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(3)], {
  description: "Heading level (1, 2, or 3). Defaults to 2 when omitted.",
});

const DocumentHeadingBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("heading"),
    level: Type.Optional(DocumentHeadingLevel),
    text: Type.String({
      maxLength: MAX_HEADING_TEXT,
      description:
        "Section heading text. Populates the document's section outline and splits presentation slides.",
    }),
  },
  strict,
);

const DocumentBulletBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("bullet"),
    text: Type.String({
      maxLength: MAX_BLOCK_TEXT,
      description: "Bulleted list item text. Supports inline emphasis.",
    }),
  },
  strict,
);

const DocumentNumberedBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("numbered"),
    text: Type.String({
      maxLength: MAX_BLOCK_TEXT,
      description: "Numbered list item text. Consecutive items number automatically.",
    }),
  },
  strict,
);

const DocumentDividerBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("divider"),
  },
  strict,
);

const DocumentComponentBlock = Type.Object(
  {
    id: Name,
    type: Type.Literal("component"),
    component: Component,
    aside: Type.Optional(
      Type.String({
        maxLength: MAX_BLOCK_TEXT,
        description: "Optional Markdown commentary shown beside the component on desktop.",
      }),
    ),
  },
  strict,
);

export const DocumentBlock = Type.Union([
  DocumentTextBlock,
  DocumentHeadingBlock,
  DocumentBulletBlock,
  DocumentNumberedBlock,
  DocumentDividerBlock,
  DocumentComponentBlock,
]);
export type DocumentBlock = Static<typeof DocumentBlock>;
export type DocumentHeadingLevel = Static<typeof DocumentHeadingLevel>;

export const AppDocument = Type.Object(
  {
    blocks: Type.Array(DocumentBlock, {
      maxItems: MAX_DOCUMENT_BLOCKS,
      description: "Ordered blocks that make up the document.",
    }),
  },
  strict,
);
export type AppDocument = Static<typeof AppDocument>;

export interface InlineMetricRef {
  readonly token: string;
  readonly dataset: string;
  readonly measure: string;
}

export type InlineMetricPart =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "metric"; readonly ref: InlineMetricRef };

export interface DocumentMetricRef {
  readonly blockId: string;
  readonly ref: InlineMetricRef;
}

const INLINE_METRIC_SOURCE = "\\{\\{metric:([a-z][a-z0-9_]*):([a-zA-Z0-9_.]+)\\}\\}";
const EXACT_METRIC_RE = new RegExp(`^${INLINE_METRIC_SOURCE}$`);

/** Builds a canonical inline metric token for storage in document block text. */
export function formatMetricToken(dataset: string, measure: string): string {
  return `{{metric:${dataset}:${measure}}}`;
}

/** Parses one `{{metric:dataset:measure}}` token, or returns undefined if malformed. */
export function parseMetricToken(token: string): InlineMetricRef | undefined {
  const match = EXACT_METRIC_RE.exec(token);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { token, dataset: match[1], measure: match[2] };
}

/** Splits text into alternating prose and inline metric token segments. */
export function splitInlineMetricParts(text: string): InlineMetricPart[] {
  const re = new RegExp(INLINE_METRIC_SOURCE, "g");
  const parts: InlineMetricPart[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(re)) {
    const start = match.index;
    const dataset = match[1];
    const measure = match[2];
    if (dataset === undefined || measure === undefined) {
      continue;
    }
    if (start > lastIndex) {
      parts.push({ kind: "text", value: text.slice(lastIndex, start) });
    }
    parts.push({ kind: "metric", ref: { token: match[0], dataset, measure } });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return parts;
}

function blockMetricText(block: DocumentBlock): string | undefined {
  if (block.type === "component") {
    return block.aside;
  }
  return block.type === "divider" ? undefined : block.text;
}

/** Extracts every inline metric token referenced across a document's blocks. */
export function documentMetricRefs(blocks: readonly DocumentBlock[]): DocumentMetricRef[] {
  const refs: DocumentMetricRef[] = [];
  for (const block of blocks) {
    const text = blockMetricText(block);
    if (text === undefined || !text.includes("{{metric:")) {
      continue;
    }
    for (const part of splitInlineMetricParts(text)) {
      if (part.kind === "metric") {
        refs.push({ blockId: block.id, ref: part.ref });
      }
    }
  }
  return refs;
}

/** Extracts every distinct dataset name referenced by inline metric tokens in a document. */
export function inlineMetricDatasets(blocks: readonly DocumentBlock[]): string[] {
  return [...new Set(documentMetricRefs(blocks).map(({ ref }) => ref.dataset))];
}
