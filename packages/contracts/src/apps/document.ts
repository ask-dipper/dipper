// Document apps (concept/documents.md): an ordered list of prose, heading, divider, and governed
// component blocks inside an app file.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Component } from "./kinds/index.ts";
import { Name } from "./kinds/parts.ts";

const MAX_DOCUMENT_BLOCKS = 200;
const MAX_BLOCK_TEXT = 20_000;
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
