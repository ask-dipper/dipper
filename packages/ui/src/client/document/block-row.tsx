// Renders one document block (text, heading, bullet, numbered, divider, or governed component
// with optional aside) along with Notebook-mode hover handles, drag-and-drop, and inline menus.
import type { AppOp, Component, DocumentBlock } from "@dipper/core/browser";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Columns2Icon,
  CopyIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  SparklesIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react";
import { memo, useMemo, type ReactNode } from "react";
import { ComponentView } from "../components/kinds/component.tsx";
import { tileDatasets } from "../data/use-datasets.ts";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { AskBar, AskPendingBar, type AskTarget } from "./ask-bar.tsx";
import { componentHeight } from "./blocks.ts";
import { InlineProse } from "./inline-prose.tsx";
import { BlockActionsMenu, SlashMenu, type MenuAction } from "./menus.tsx";
import type { BlockDragState, BlockMenuState, DocumentActions } from "./use-document-actions.ts";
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

export interface BlockRowProps {
  readonly block: DocumentBlock;
  readonly index: number;
  readonly total: number;
  readonly listNumber?: number | undefined;
  readonly domId: string;
  readonly notebook: boolean;
  readonly showPlaceholder: boolean;
  readonly canAsk: boolean;
  readonly canImport: boolean;
  readonly actions: DocumentActions;
  readonly onEditComponent: (componentId: string, title: string) => void;
  readonly onSelectAllBlocks: () => void;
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

/** The keys every editable field handles the same way: select all, undo, and redo. */
function sharedHandlers({ block, actions, onSelectAllBlocks }: BlockRowProps) {
  return {
    onSelectAllBlocks,
    onUndo: (dirtyText?: string) =>
      actions.undo(dirtyText === undefined ? undefined : { blockId: block.id, text: dirtyText }),
    onRedo: actions.redo,
  };
}

/** The handlers of a field that holds the block's own text, where Enter and `/` add blocks. */
function textHandlers(row: BlockRowProps) {
  const { block, index, actions } = row;
  return {
    ...sharedHandlers(row),
    onCommit: (value: string, extraOps?: readonly AppOp[]) => {
      actions.commitText(block.id, value, extraOps);
    },
    onSlash: () => {
      actions.openMenu(block.id, "slash");
    },
    onEnter: (left: string, right: string) => {
      actions.splitEnter(index, left, right);
    },
    onRemoveEmpty: () => {
      actions.removeAt(index);
    },
  };
}

function ComponentBlockBody({
  block,
  row,
}: {
  readonly block: Extract<DocumentBlock, { type: "component" }>;
  readonly row: BlockRowProps;
}): ReactNode {
  const { notebook, actions } = row;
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
            key={`aside-${String(actions.epoch)}`}
            text={block.aside}
            label="Component commentary"
            placeholder="Add context for this block"
            {...sharedHandlers(row)}
            onCommit={(value, extraOps) => {
              actions.commitAside(block.id, value, extraOps);
            }}
          />
        ) : (
          <InlineProse text={block.aside} />
        )}
      </div>
    </div>
  );
}

function HeadingBlockBody({
  block,
  row,
}: {
  readonly block: Extract<DocumentBlock, { type: "heading" }>;
  readonly row: BlockRowProps;
}): ReactNode {
  const { index, notebook, actions } = row;
  const level = block.level ?? 2;
  if (notebook) {
    return (
      <Writing
        key={`heading-${String(level)}-${String(actions.epoch)}`}
        text={block.text}
        headingLevel={level}
        placeholder={HEADING_PLACEHOLDERS[level]}
        {...textHandlers(row)}
        onUnwrap={(text) => {
          actions.unwrapAt(index, text);
        }}
      />
    );
  }
  const Tag = HEADING_TAGS[level];
  return <Tag className={`doc-heading doc-heading-${String(level)}`}>{block.text}</Tag>;
}

function ListBlockBody({
  block,
  row,
}: {
  readonly block: Extract<DocumentBlock, { type: "bullet" | "numbered" }>;
  readonly row: BlockRowProps;
}): ReactNode {
  const { index, listNumber, notebook, actions } = row;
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
            key={`${block.type}-${String(actions.epoch)}`}
            text={block.text}
            label={ordered ? "Numbered list item" : "Bulleted list item"}
            placeholder="List item"
            {...textHandlers(row)}
            onUnwrap={(text) => {
              actions.unwrapAt(index, text);
            }}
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
  row,
}: {
  readonly block: Extract<DocumentBlock, { type: "text" }>;
  readonly row: BlockRowProps;
}): ReactNode {
  const { index, notebook, showPlaceholder, actions } = row;
  if (!notebook) {
    return block.text.trim() === "" ? null : <InlineProse text={block.text} />;
  }
  return (
    <Writing
      key={`text-${String(actions.epoch)}`}
      text={block.text}
      placeholder={showPlaceholder ? "Write something, / for blocks, @ for metrics" : ""}
      {...textHandlers(row)}
      onTransform={(transform) => {
        actions.transformAt(index, transform);
      }}
    />
  );
}

function BlockBody({ row }: { readonly row: BlockRowProps }): ReactNode {
  const { block } = row;
  switch (block.type) {
    case "divider":
      return <hr />;
    case "component":
      return <ComponentBlockBody block={block} row={row} />;
    case "heading":
      return <HeadingBlockBody block={block} row={row} />;
    case "bullet":
    case "numbered":
      return <ListBlockBody block={block} row={row} />;
    case "text":
      return <TextBlockBody block={block} row={row} />;
  }
}

function BlockHandles({
  blockId,
  openKind,
  actions,
}: {
  readonly blockId: string;
  readonly openKind: BlockMenuState["kind"] | undefined;
  readonly actions: DocumentActions;
}): ReactNode {
  return (
    <div className="doc-handles">
      <button
        type="button"
        aria-label="Insert block"
        aria-expanded={openKind === "slash"}
        title="Add block below"
        onClick={() => {
          actions.openMenu(blockId, "slash");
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
          actions.startDrag(blockId);
        }}
        onDragEnd={actions.endDrag}
        onClick={() => {
          actions.openMenu(blockId, "actions");
        }}
      >
        <GripVerticalIcon aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function componentItems(
  block: Extract<DocumentBlock, { type: "component" }>,
  { actions, onEditComponent }: BlockRowProps,
): MenuAction[] {
  const { component, aside } = block;
  return [
    {
      label: "Edit formatting",
      icon: PencilIcon,
      run: () => {
        onEditComponent(component.id, component.title ?? component.id);
        actions.closeMenu();
      },
    },
    {
      label: aside === undefined ? "Add commentary" : "Remove commentary",
      icon: Columns2Icon,
      run: () => {
        actions.commitAside(block.id, aside === undefined ? "" : null);
        actions.closeMenu();
      },
    },
  ];
}

function arrangeItems({ index, total, actions }: BlockRowProps): MenuAction[] {
  const move = (label: string, icon: LucideIcon, to: number): MenuAction => ({
    label,
    icon,
    run: () => {
      actions.moveBlock(index, to);
    },
  });
  return [
    {
      label: "Duplicate",
      icon: CopyIcon,
      run: () => {
        actions.duplicateAt(index);
      },
    },
    ...(index > 0 ? [move("Move up", ArrowUpIcon, index - 1)] : []),
    ...(index < total - 1 ? [move("Move down", ArrowDownIcon, index + 1)] : []),
  ];
}

function actionGroups(row: BlockRowProps): MenuAction[][] {
  const { block, index, canAsk, actions } = row;
  const ask: MenuAction = {
    label: "Ask Dipper",
    icon: SparklesIcon,
    run: () => {
      actions.openAskOnBlock(index);
    },
  };
  const remove: MenuAction = {
    label: "Delete",
    icon: Trash2Icon,
    danger: true,
    run: () => {
      actions.removeAt(index);
    },
  };
  const content = [
    ...(canAsk ? [ask] : []),
    ...(block.type === "component" ? componentItems(block, row) : []),
  ];
  return [content, arrangeItems(row), [remove]].filter((group) => group.length > 0);
}

function BlockMenus({
  openMenu,
  row,
}: {
  readonly openMenu: BlockMenuState | undefined;
  readonly row: BlockRowProps;
}): ReactNode {
  if (openMenu === undefined) {
    return null;
  }
  const { block, index, actions } = row;
  const close = (): void => {
    actions.closeMenu(block.id);
  };
  if (openMenu.kind === "actions") {
    return <BlockActionsMenu above={openMenu.above} groups={actionGroups(row)} onClose={close} />;
  }
  return (
    <SlashMenu
      above={openMenu.above}
      canAsk={row.canAsk}
      canImport={row.canImport}
      onPick={(action) => {
        actions.slashPick(index, action);
      }}
      onClose={close}
    />
  );
}

function rowClassName(blockId: string, drag: BlockDragState): string {
  const stateClass = dropClass(blockId, drag);
  return stateClass === "" ? "doc-block" : `doc-block ${stateClass}`;
}

function headingLevelAttr(block: DocumentBlock): string | undefined {
  return block.type === "heading" ? String(block.level ?? 2) : undefined;
}

function BlockAskSlot({
  asking,
  row,
}: {
  readonly asking: AskTarget | undefined;
  readonly row: BlockRowProps;
}): ReactNode {
  const { block, notebook, actions } = row;
  if (asking !== undefined) {
    return <AskBar target={asking} onSubmit={actions.submitAsk} onCancel={actions.closeAsk} />;
  }
  if (notebook && actions.pendingAsk?.blockId === block.id) {
    return (
      <AskPendingBar prompt={actions.pendingAsk.prompt} onDismiss={actions.dismissPendingAsk} />
    );
  }
  return null;
}

export function BlockRow(props: BlockRowProps): ReactNode {
  const { block, index, domId, notebook, actions } = props;
  const { menu, drag, askTarget } = actions;
  const openMenu = menu?.blockId === block.id ? menu : undefined;
  const asking = notebook && askTarget?.blockId === block.id ? askTarget : undefined;
  const canAcceptDrop = notebook && drag.draggingId !== undefined;

  return (
    <div
      id={domId}
      data-block={block.id}
      data-block-type={block.type}
      data-heading-level={headingLevelAttr(block)}
      data-asking={asking !== undefined ? "true" : undefined}
      className={rowClassName(block.id, drag)}
      onDragOver={(event) => {
        if (canAcceptDrop && drag.draggingId !== block.id) {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          actions.dragOver(block.id, event.clientY > rect.top + rect.height / 2);
        }
      }}
      onDrop={(event) => {
        if (canAcceptDrop) {
          event.preventDefault();
          actions.dropAt(index);
        }
      }}
    >
      {notebook ? (
        <BlockHandles blockId={block.id} openKind={openMenu?.kind} actions={actions} />
      ) : null}
      <BlockBody row={props} />
      <BlockAskSlot asking={asking} row={props} />
      <BlockMenus openMenu={openMenu} row={props} />
    </div>
  );
}
