// Renders one document block (text, heading, bullet, numbered, divider, or governed component
// with optional aside) along with Notebook-mode hover handles, drag-and-drop, and inline menus.
import type { Component, DocumentBlock } from "@dipper/core/browser";
import { GripVerticalIcon, PlusIcon } from "lucide-react";
import { memo, useMemo, type ReactNode } from "react";
import { ComponentView } from "../components/kinds/component.tsx";
import { tileDatasets } from "../data/use-datasets.ts";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { AskBar, AskPendingBar, type AskTarget } from "./ask-bar.tsx";
import { componentHeight } from "./blocks.ts";
import type { MetricInsert } from "./inline-metrics.ts";
import { InlineProse } from "./inline-prose.tsx";
import type { BlockTransform } from "./markdown-shortcuts.ts";
import { BlockActionsMenu, SlashMenu, type SlashAction } from "./menus.tsx";
import { Writing } from "./writing.tsx";

const HEADING_TAGS = { 1: "h2", 2: "h2", 3: "h3" } as const;
const HEADING_PLACEHOLDERS = { 1: "Heading 1", 2: "Heading 2", 3: "Heading 3" } as const;

/** Renders a governed component inside a document block, subscribed only to its own datasets. */
const DocumentComponent = memo(function DocumentComponent({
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

export interface BlockMenuState {
  readonly blockId: string;
  readonly kind: "slash" | "actions";
  readonly above: boolean;
}

export interface BlockDragState {
  readonly draggingId: string | undefined;
  readonly overId: string | undefined;
  readonly overAfter: boolean;
}

export interface BlockRowProps {
  readonly block: DocumentBlock;
  readonly index: number;
  readonly total: number;
  readonly epoch: number;
  readonly listNumber?: number | undefined;
  readonly domId: string;
  readonly notebook: boolean;
  readonly showPlaceholder: boolean;
  readonly canAsk: boolean;
  readonly canImport: boolean;
  readonly menu: BlockMenuState | undefined;
  readonly drag: BlockDragState;
  readonly askTarget: AskTarget | undefined;
  readonly pendingAsk: { readonly blockId: string; readonly prompt: string } | undefined;
  readonly onOpenMenu: (blockId: string, kind: "slash" | "actions") => void;
  readonly onCloseMenu: (restoreBlockId?: string) => void;
  readonly onSlashPick: (index: number, action: SlashAction) => void;
  readonly onAskBlock: (index: number) => void;
  readonly onSubmitAsk: (prompt: string) => void;
  readonly onCancelAsk: () => void;
  readonly onDismissPendingAsk: () => void;
  readonly onEditComponent: (componentId: string, title: string) => void;
  readonly onTransform: (index: number, transform: BlockTransform) => void;
  readonly onUnwrap: (index: number, text: string) => void;
  readonly onCommitText: (blockId: string, value: string) => void;
  readonly onCommitAside: (blockId: string, value: string | null) => void;
  readonly onCommitMetricText: (blockId: string, value: string, insert: MetricInsert) => void;
  readonly onCommitMetricAside: (blockId: string, value: string, insert: MetricInsert) => void;
  readonly onEnter: (index: number, left: string, right: string) => void;
  readonly onRemoveEmpty: (index: number) => void;
  readonly onSelectAllBlocks: () => void;
  readonly onUndo: (blockId: string, dirtyText?: string) => boolean;
  readonly onRedo: () => boolean;
  readonly onDuplicate: (index: number) => void;
  readonly onMove: (from: number, to: number) => void;
  readonly onDelete: (index: number) => void;
  readonly onDragStart: (blockId: string) => void;
  readonly onDragOver: (blockId: string, after: boolean) => void;
  readonly onDrop: (targetIndex: number) => void;
  readonly onDragEnd: () => void;
}

function dropClass(blockId: string, drag: BlockDragState): string {
  if (drag.draggingId === blockId) {
    return "doc-moving";
  }
  if (drag.overId === blockId && drag.draggingId !== undefined) {
    return drag.overAfter ? "doc-drop-after" : "doc-drop-before";
  }
  return "";
}

function ComponentBlockBody({
  block,
  epoch,
  notebook,
  callbacks,
}: {
  readonly block: Extract<DocumentBlock, { type: "component" }>;
  readonly epoch: number;
  readonly notebook: boolean;
  readonly callbacks: BodyCallbacks;
}): ReactNode {
  const chart = <DocumentComponent component={block.component} />;
  if (block.aside === undefined) {
    return chart;
  }
  return (
    <div className="doc-component-grid">
      {chart}
      <div className="doc-aside">
        {notebook ? (
          <Writing
            key={`aside-${String(epoch)}`}
            text={block.aside}
            label="Component commentary"
            placeholder="Add context for this block"
            onCommit={callbacks.onCommitAside}
            onCommitMetric={callbacks.onCommitMetricAside}
            onSelectAllBlocks={callbacks.onSelectAllBlocks}
            onUndo={callbacks.onUndo}
            onRedo={callbacks.onRedo}
          />
        ) : (
          <InlineProse text={block.aside} />
        )}
      </div>
    </div>
  );
}

interface BodyCallbacks {
  readonly onOpenSlash: () => void;
  readonly onTransform: (transform: BlockTransform) => void;
  readonly onUnwrap: (text: string) => void;
  readonly onCommitText: (value: string) => void;
  readonly onCommitAside: (value: string) => void;
  readonly onCommitMetricText: (value: string, insert: MetricInsert) => void;
  readonly onCommitMetricAside: (value: string, insert: MetricInsert) => void;
  readonly onEnter: (left: string, right: string) => void;
  readonly onRemoveEmpty: () => void;
  readonly onSelectAllBlocks: () => void;
  readonly onUndo: (dirtyText?: string) => boolean;
  readonly onRedo: () => boolean;
}

function HeadingBlockBody({
  block,
  epoch,
  notebook,
  callbacks,
}: {
  readonly block: Extract<DocumentBlock, { type: "heading" }>;
  readonly epoch: number;
  readonly notebook: boolean;
  readonly callbacks: BodyCallbacks;
}): ReactNode {
  const level = block.level ?? 2;
  if (notebook) {
    return (
      <Writing
        key={`heading-${String(level)}-${String(epoch)}`}
        text={block.text}
        headingLevel={level}
        placeholder={HEADING_PLACEHOLDERS[level]}
        onCommit={callbacks.onCommitText}
        onSlash={callbacks.onOpenSlash}
        onEnter={callbacks.onEnter}
        onUnwrap={callbacks.onUnwrap}
        onRemoveEmpty={callbacks.onRemoveEmpty}
        onSelectAllBlocks={callbacks.onSelectAllBlocks}
        onUndo={callbacks.onUndo}
        onRedo={callbacks.onRedo}
      />
    );
  }
  const Tag = HEADING_TAGS[level];
  return <Tag className={`doc-heading doc-heading-${String(level)}`}>{block.text}</Tag>;
}

function ListBlockBody({
  block,
  epoch,
  listNumber,
  notebook,
  callbacks,
}: {
  readonly block: Extract<DocumentBlock, { type: "bullet" | "numbered" }>;
  readonly epoch: number;
  readonly listNumber: number | undefined;
  readonly notebook: boolean;
  readonly callbacks: BodyCallbacks;
}): ReactNode {
  const ordered = block.type === "numbered";
  const marker = ordered ? `${String(listNumber ?? 1)}.` : "•";
  return (
    <div className="doc-list-row">
      <span
        className={ordered ? "doc-list-marker doc-list-number" : "doc-list-marker"}
        aria-hidden={ordered ? undefined : "true"}
      >
        {marker}
      </span>
      <div className="doc-list-content">
        {notebook ? (
          <Writing
            key={`${block.type}-${String(epoch)}`}
            text={block.text}
            label={ordered ? "Numbered list item" : "Bulleted list item"}
            placeholder="List item"
            onCommit={callbacks.onCommitText}
            onCommitMetric={callbacks.onCommitMetricText}
            onSlash={callbacks.onOpenSlash}
            onEnter={callbacks.onEnter}
            onUnwrap={callbacks.onUnwrap}
            onRemoveEmpty={callbacks.onRemoveEmpty}
            onSelectAllBlocks={callbacks.onSelectAllBlocks}
            onUndo={callbacks.onUndo}
            onRedo={callbacks.onRedo}
          />
        ) : block.text.trim() === "" ? null : (
          <InlineProse text={block.text} />
        )}
      </div>
    </div>
  );
}

function TextBlockBody({
  block,
  epoch,
  notebook,
  showPlaceholder,
  callbacks,
}: {
  readonly block: Extract<DocumentBlock, { type: "text" }>;
  readonly epoch: number;
  readonly notebook: boolean;
  readonly showPlaceholder: boolean;
  readonly callbacks: BodyCallbacks;
}): ReactNode {
  if (!notebook) {
    return block.text.trim() === "" ? null : <InlineProse text={block.text} />;
  }
  return (
    <Writing
      key={`text-${String(epoch)}`}
      text={block.text}
      placeholder={showPlaceholder ? "Write something, / for blocks, @ for metrics" : ""}
      onCommit={callbacks.onCommitText}
      onCommitMetric={callbacks.onCommitMetricText}
      onSlash={callbacks.onOpenSlash}
      onTransform={callbacks.onTransform}
      onEnter={callbacks.onEnter}
      onRemoveEmpty={callbacks.onRemoveEmpty}
      onSelectAllBlocks={callbacks.onSelectAllBlocks}
      onUndo={callbacks.onUndo}
      onRedo={callbacks.onRedo}
    />
  );
}

function BlockBody({
  block,
  epoch,
  listNumber,
  notebook,
  showPlaceholder,
  callbacks,
}: {
  readonly block: DocumentBlock;
  readonly epoch: number;
  readonly listNumber: number | undefined;
  readonly notebook: boolean;
  readonly showPlaceholder: boolean;
  readonly callbacks: BodyCallbacks;
}): ReactNode {
  if (block.type === "divider") {
    return <hr />;
  }
  if (block.type === "component") {
    return (
      <ComponentBlockBody block={block} epoch={epoch} notebook={notebook} callbacks={callbacks} />
    );
  }
  if (block.type === "heading") {
    return (
      <HeadingBlockBody block={block} epoch={epoch} notebook={notebook} callbacks={callbacks} />
    );
  }
  if (block.type === "bullet" || block.type === "numbered") {
    return (
      <ListBlockBody
        block={block}
        epoch={epoch}
        listNumber={listNumber}
        notebook={notebook}
        callbacks={callbacks}
      />
    );
  }
  return (
    <TextBlockBody
      block={block}
      epoch={epoch}
      notebook={notebook}
      showPlaceholder={showPlaceholder}
      callbacks={callbacks}
    />
  );
}

function BlockHandles({
  blockId,
  openKind,
  onOpenMenu,
  onDragStart,
  onDragEnd,
}: {
  readonly blockId: string;
  readonly openKind: "slash" | "actions" | undefined;
  readonly onOpenMenu: (blockId: string, kind: "slash" | "actions") => void;
  readonly onDragStart: (blockId: string) => void;
  readonly onDragEnd: () => void;
}): ReactNode {
  return (
    <div className="doc-handles">
      <button
        type="button"
        aria-label="Insert block"
        aria-expanded={openKind === "slash"}
        title="Add block below"
        onClick={() => {
          onOpenMenu(blockId, "slash");
        }}
      >
        <PlusIcon aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        draggable
        aria-label="Block actions"
        aria-expanded={openKind === "actions"}
        title="Drag to move or click for actions"
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", blockId);
          onDragStart(blockId);
        }}
        onDragEnd={onDragEnd}
        onClick={() => {
          onOpenMenu(blockId, "actions");
        }}
      >
        <GripVerticalIcon aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function ActionMenuFor({
  above,
  props,
}: {
  readonly above: boolean;
  readonly props: BlockRowProps;
}): ReactNode {
  const { block, index, total } = props;
  const comp = block.type === "component" ? block : undefined;
  return (
    <BlockActionsMenu
      above={above}
      canAsk={props.canAsk}
      isComponent={comp !== undefined}
      hasAside={comp?.aside !== undefined}
      canMoveUp={index > 0}
      canMoveDown={index < total - 1}
      onAskBlock={() => {
        props.onAskBlock(index);
      }}
      onEditComponent={() => {
        if (comp !== undefined) {
          props.onEditComponent(comp.component.id, comp.component.title ?? comp.component.id);
        }
        props.onCloseMenu();
      }}
      onToggleAside={() => {
        if (comp !== undefined) {
          props.onCommitAside(comp.id, comp.aside === undefined ? "" : null);
        }
        props.onCloseMenu();
      }}
      onDuplicate={() => {
        props.onDuplicate(index);
      }}
      onMoveUp={() => {
        props.onMove(index, index - 1);
      }}
      onMoveDown={() => {
        props.onMove(index, index + 1);
      }}
      onDelete={() => {
        props.onDelete(index);
      }}
      onClose={() => {
        props.onCloseMenu(block.id);
      }}
    />
  );
}

function BlockMenus({
  openMenu,
  props,
}: {
  readonly openMenu: BlockMenuState | undefined;
  readonly props: BlockRowProps;
}): ReactNode {
  if (openMenu === undefined) {
    return null;
  }
  if (openMenu.kind === "slash") {
    return (
      <SlashMenu
        above={openMenu.above}
        canAsk={props.canAsk}
        canImport={props.canImport}
        onPick={(action) => {
          props.onSlashPick(props.index, action);
        }}
        onClose={() => {
          props.onCloseMenu(props.block.id);
        }}
      />
    );
  }
  return <ActionMenuFor above={openMenu.above} props={props} />;
}

function makeBodyCallbacks(props: BlockRowProps): BodyCallbacks {
  const { block, index } = props;
  return {
    onOpenSlash: () => {
      props.onOpenMenu(block.id, "slash");
    },
    onTransform: (transform) => {
      props.onTransform(index, transform);
    },
    onUnwrap: (text) => {
      props.onUnwrap(index, text);
    },
    onCommitText: (value) => {
      props.onCommitText(block.id, value);
    },
    onCommitAside: (value) => {
      props.onCommitAside(block.id, value);
    },
    onCommitMetricText: (value, insert) => {
      props.onCommitMetricText(block.id, value, insert);
    },
    onCommitMetricAside: (value, insert) => {
      props.onCommitMetricAside(block.id, value, insert);
    },
    onEnter: (left, right) => {
      props.onEnter(index, left, right);
    },
    onRemoveEmpty: () => {
      props.onRemoveEmpty(index);
    },
    onSelectAllBlocks: props.onSelectAllBlocks,
    onUndo: (dirtyText) => props.onUndo(block.id, dirtyText),
    onRedo: props.onRedo,
  };
}

function rowClassName(blockId: string, drag: BlockDragState): string {
  const stateClass = dropClass(blockId, drag);
  return stateClass === "" ? "doc-block" : `doc-block ${stateClass}`;
}

function headingLevelAttr(block: DocumentBlock): string | undefined {
  return block.type === "heading" ? String(block.level ?? 2) : undefined;
}

function askingTargetFor(
  notebook: boolean,
  askTarget: AskTarget | undefined,
  blockId: string,
): AskTarget | undefined {
  return notebook && askTarget?.blockId === blockId ? askTarget : undefined;
}

function BlockAskSlot({
  notebook,
  blockId,
  askTarget,
  pendingAsk,
  onSubmitAsk,
  onCancelAsk,
  onDismissPendingAsk,
}: Pick<
  BlockRowProps,
  "notebook" | "askTarget" | "pendingAsk" | "onSubmitAsk" | "onCancelAsk" | "onDismissPendingAsk"
> & { readonly blockId: string }): ReactNode {
  const askingHere = askingTargetFor(notebook, askTarget, blockId);
  if (askingHere !== undefined) {
    return <AskBar target={askingHere} onSubmit={onSubmitAsk} onCancel={onCancelAsk} />;
  }
  if (notebook && pendingAsk?.blockId === blockId) {
    return <AskPendingBar prompt={pendingAsk.prompt} onDismiss={onDismissPendingAsk} />;
  }
  return null;
}

export function BlockRow(props: BlockRowProps): ReactNode {
  const { block, index, domId, notebook, menu, drag, askTarget } = props;
  const openMenu = menu?.blockId === block.id ? menu : undefined;
  const askingHere = askingTargetFor(notebook, askTarget, block.id);
  const canAcceptDrop = notebook && drag.draggingId !== undefined;

  return (
    <div
      id={domId}
      data-block={block.id}
      data-block-type={block.type}
      data-heading-level={headingLevelAttr(block)}
      data-asking={askingHere !== undefined ? "true" : undefined}
      className={rowClassName(block.id, drag)}
      onDragOver={(event) => {
        if (canAcceptDrop && drag.draggingId !== block.id) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          props.onDragOver(block.id, event.clientY > rect.top + rect.height / 2);
        }
      }}
      onDrop={(event) => {
        if (canAcceptDrop) {
          event.preventDefault();
          props.onDrop(index);
        }
      }}
    >
      {notebook ? (
        <BlockHandles
          blockId={block.id}
          openKind={openMenu?.kind}
          onOpenMenu={props.onOpenMenu}
          onDragStart={props.onDragStart}
          onDragEnd={props.onDragEnd}
        />
      ) : null}
      <BlockBody
        block={block}
        epoch={props.epoch}
        listNumber={props.listNumber}
        notebook={notebook}
        showPlaceholder={props.showPlaceholder}
        callbacks={makeBodyCallbacks(props)}
      />
      <BlockAskSlot
        notebook={notebook}
        blockId={block.id}
        askTarget={askTarget}
        pendingAsk={props.pendingAsk}
        onSubmitAsk={props.onSubmitAsk}
        onCancelAsk={props.onCancelAsk}
        onDismissPendingAsk={props.onDismissPendingAsk}
      />
      <BlockMenus openMenu={openMenu} props={props} />
    </div>
  );
}
