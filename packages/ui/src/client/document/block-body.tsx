// What a document block shows: words, a heading, a list item, a divider, or a component with its
// commentary. This is how Reader and Present draw it. In Notebook the editor draws the words.
import type { Component, DocumentBlock } from "@dipper/core/browser";
import { memo, useMemo, type ReactNode } from "react";
import { ComponentView } from "../components/kinds/component.tsx";
import { tileDatasets } from "../data/use-datasets.ts";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { componentHeight } from "./blocks.ts";
import { blockAttributes } from "./document-schema.ts";
import { InlineProse } from "./inline-prose.tsx";

const HEADING_TAGS = { 1: "h2", 2: "h2", 3: "h3" } as const;

/** Renders a governed component inside a document block, subscribed only to its own datasets. */
export const DocumentComponent = memo(function DocumentComponent({
  component,
}: {
  readonly component: Component;
}) {
  const page = usePage();
  const select = useMemo(() => tileDatasets(component), [component]);
  const height = componentHeight(component);
  return (
    <div
      className="doc-component-slot"
      data-component-type={component.type}
      style={height === undefined ? undefined : { height: `${String(height)}px` }}
    >
      <TileSlice {...page} component={component} datasets={select(page.datasets)} />
    </div>
  );
});

const TileSlice = memo(function TileSlice({
  component,
  ...page
}: Page & { readonly component: Component }) {
  return (
    <TilePageProvider value={page}>
      <ComponentView component={component} />
    </TilePageProvider>
  );
});

function ListRow({
  number,
  children,
}: {
  /** The item's number, or nothing for a bullet. */
  readonly number?: number | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="doc-list-row">
      <span
        className={number === undefined ? "doc-list-marker" : "doc-list-marker doc-list-number"}
        aria-hidden={number === undefined ? "true" : undefined}
      >
        {number === undefined ? "•" : `${String(number)}.`}
      </span>
      <div className="doc-list-content">{children}</div>
    </div>
  );
}

function Words({ text }: { readonly text: string }): ReactNode {
  return text.trim() === "" ? null : <InlineProse text={text} />;
}

function BlockBody({
  block,
  number,
}: {
  readonly block: DocumentBlock;
  readonly number: number;
}): ReactNode {
  switch (block.type) {
    case "divider":
      return <hr />;
    case "component":
      return block.aside === undefined ? (
        <DocumentComponent component={block.component} />
      ) : (
        <div className="doc-component-grid">
          <DocumentComponent component={block.component} />
          <div className="doc-aside">
            <InlineProse text={block.aside} />
          </div>
        </div>
      );
    case "heading": {
      const level = block.level ?? 2;
      const Tag = HEADING_TAGS[level];
      return <Tag className={`doc-heading doc-heading-${String(level)}`}>{block.text}</Tag>;
    }
    case "bullet":
    case "numbered":
      return (
        <ListRow number={block.type === "numbered" ? number : undefined}>
          <Words text={block.text} />
        </ListRow>
      );
    case "text":
      return <Words text={block.text} />;
  }
}

/** A block as Reader and Present show it. */
export function ReaderBlock(props: {
  readonly block: DocumentBlock;
  readonly number: number;
}): ReactNode {
  return (
    <div className="doc-block" {...blockAttributes(props.block)}>
      <BlockBody {...props} />
    </div>
  );
}
