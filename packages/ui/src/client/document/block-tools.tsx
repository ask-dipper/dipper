// What floats over the blocks of a Notebook page: the handles beside the block under the pointer
// and the one with the caret, and the menus those open. The words themselves are the editor's.
import type { AppOp, DocumentBlock } from "@dipper/core/browser";
import { NodeSelection } from "@tiptap/pm/state";
import { useEditorState, type Editor } from "@tiptap/react";
import { GripVerticalIcon, PlusIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { blockAttributes, blockOf, findBlock } from "./document-schema.ts";
import type { SelectedSourceComponent } from "./from-app-dialog.tsx";
import { BlockActionsMenu, SlashMenu, type SlashAction } from "./menus.tsx";
import type { DocumentAsk } from "./use-document-ask.ts";

export interface BlockMenuState {
  readonly blockId: string;
  readonly kind: "slash" | "actions";
  readonly above: boolean;
}

export interface DocumentEditing {
  readonly editor: Editor;
  /** The blocks as last saved or shown. */
  readonly blocks: readonly DocumentBlock[];
  readonly menu: BlockMenuState | undefined;
  readonly ask: DocumentAsk;
  readonly undoNotice: string | undefined;
  readonly importOpen: boolean;
  readonly saving: boolean;
  readonly openMenu: (blockId: string, kind: BlockMenuState["kind"]) => void;
  /** Closes the menu, and gives the keyboard back to the page unless told not to. */
  readonly closeMenu: (restoreFocus?: boolean) => void;
  readonly pick: (blockId: string, action: SlashAction) => void;
  readonly askAbout: (blockId: string) => void;
  readonly duplicate: (blockId: string) => void;
  readonly remove: (blockId: string) => void;
  readonly move: (blockId: string, by: -1 | 1) => void;
  readonly toggleAside: (blockId: string) => void;
  readonly openImport: (blockId: string) => void;
  readonly closeImport: () => void;
  readonly confirmImport: (picked: SelectedSourceComponent) => void;
  readonly dismissUndoNotice: () => void;
  /** Makes a change that needs these ops too, such as a metric's dataset, as one save. */
  readonly saveWith: (ops: readonly AppOp[], change: () => void) => void;
}

export interface BlockToolsProps {
  readonly editing: DocumentEditing;
  readonly canAsk: boolean;
  readonly canImport: boolean;
  readonly onEditComponent: (componentId: string, title: string) => void;
}

type BlockToolProps = BlockToolsProps & { readonly block: DocumentBlock };

/** What the editor's own drop moves, and draws the place of. */
function setDragging({ view }: Editor, dragging: Editor["view"]["dragging"]): void {
  view.dragging = dragging;
}

function startDrag(editor: Editor, id: string, data: DataTransfer): void {
  const { view, state } = editor;
  const at = findBlock(state.doc, id);
  if (at === undefined) {
    return;
  }
  const selection = NodeSelection.create(state.doc, at.pos);
  view.dispatch(state.tr.setSelection(selection));
  setDragging(editor, { slice: selection.content(), move: true });
  data.effectAllowed = "move";
  data.setData("text/plain", id);
  const row = view.nodeDOM(at.pos);
  if (row instanceof Element) {
    data.setDragImage(row, 0, 0);
  }
}

function Handles({ block, editing }: BlockToolProps): ReactNode {
  const { editor, menu, openMenu, closeMenu } = editing;
  const open = menu?.blockId === block.id ? menu.kind : undefined;
  return (
    <div className="doc-handles">
      <button
        type="button"
        aria-label="Insert block"
        aria-expanded={open === "slash"}
        title="Add block below"
        onClick={() => {
          openMenu(block.id, "slash");
        }}
      >
        <PlusIcon aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        draggable
        aria-label="Block actions"
        aria-expanded={open === "actions"}
        title="Drag to move or click for actions"
        onDragStart={(event) => {
          closeMenu();
          startDrag(editor, block.id, event.dataTransfer);
        }}
        onDragEnd={() => {
          setDragging(editor, null);
        }}
        onClick={() => {
          openMenu(block.id, "actions");
        }}
      >
        <GripVerticalIcon aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function Actions({
  block,
  above,
  editing,
  canAsk,
  onEditComponent,
}: BlockToolProps & { readonly above: boolean }): ReactNode {
  const at = findBlock(editing.editor.state.doc, block.id);
  const component = block.type === "component" ? block.component : undefined;
  const { id } = block;
  return (
    <BlockActionsMenu
      above={above}
      canAsk={canAsk}
      isComponent={component !== undefined}
      hasAside={block.type === "component" && block.aside !== undefined}
      canMoveUp={(at?.index ?? 0) > 0}
      canMoveDown={(at?.index ?? 0) < editing.editor.state.doc.childCount - 1}
      onAskBlock={() => {
        editing.askAbout(id);
      }}
      onEditComponent={() => {
        if (component !== undefined) {
          onEditComponent(component.id, component.title ?? component.id);
        }
        editing.closeMenu();
      }}
      onToggleAside={() => {
        editing.toggleAside(id);
      }}
      onDuplicate={() => {
        editing.duplicate(id);
      }}
      onMoveUp={() => {
        editing.move(id, -1);
      }}
      onMoveDown={() => {
        editing.move(id, 1);
      }}
      onDelete={() => {
        editing.remove(id);
      }}
      onClose={() => {
        editing.closeMenu(true);
      }}
    />
  );
}

function OpenMenu(props: BlockToolProps): ReactNode {
  const { block, editing, canAsk, canImport } = props;
  const { menu } = editing;
  if (menu?.blockId !== block.id) {
    return null;
  }
  return menu.kind === "actions" ? (
    <Actions {...props} above={menu.above} />
  ) : (
    <SlashMenu
      above={menu.above}
      canAsk={canAsk}
      canImport={canImport}
      onPick={(action) => {
        editing.pick(block.id, action);
      }}
      onClose={() => {
        editing.closeMenu(true);
      }}
    />
  );
}

/** The block under the pointer. It stays so on the way to its handles, which are outside it. */
function useHovered(editor: Editor): string | undefined {
  const [hovered, setHovered] = useState<string>();
  useEffect(() => {
    const page = editor.view.dom.closest(".doc-notebook");
    if (page === null) {
      return undefined;
    }
    const onMove = ({ target }: Event): void => {
      const row = target instanceof Element ? target.closest("[data-block]") : null;
      const id = row?.getAttribute("data-block");
      if (typeof id === "string") {
        setHovered(id);
      }
    };
    const onLeave = (): void => {
      setHovered(undefined);
    };
    page.addEventListener("mouseover", onMove);
    page.addEventListener("mouseleave", onLeave);
    return () => {
      page.removeEventListener("mouseover", onMove);
      page.removeEventListener("mouseleave", onLeave);
    };
  }, [editor]);
  return hovered;
}

/** Draws again when the page's height changes, as when a chart above a block fills in. */
function useHeightChanges(editor: Editor): void {
  const [, setHeight] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setHeight(entry?.contentRect.height ?? 0);
    });
    observer.observe(editor.view.dom);
    return () => {
      observer.disconnect();
    };
  }, [editor]);
}

/** One block's tools, in a box laid over the block. */
function ToolsAt({
  id,
  shown,
  ...props
}: BlockToolsProps & { readonly id: string; readonly shown: boolean }): ReactNode {
  const { editor } = props.editing;
  const at = findBlock(editor.state.doc, id);
  const row = at === undefined ? null : editor.view.nodeDOM(at.pos);
  if (at === undefined || !(row instanceof HTMLElement)) {
    return null;
  }
  const block = blockOf(at.node);
  const { "data-block": _id, ...look } = blockAttributes(block);
  return (
    <div
      className="doc-tools"
      data-shown={shown ? "" : undefined}
      style={{ top: row.offsetTop, height: row.offsetHeight }}
      {...look}
    >
      <Handles {...props} block={block} />
      <OpenMenu {...props} block={block} />
    </div>
  );
}

export function BlockTools(props: BlockToolsProps): ReactNode {
  const { editor, menu } = props.editing;
  const hovered = useHovered(editor);
  useHeightChanges(editor);
  const { doc, current } = useEditorState({
    editor,
    // The document is here so that a change to it lays the tools out again.
    selector: ({ editor: { state } }) => ({
      doc: state.doc,
      current: state.selection.$head.index(0),
    }),
    equalityFn: (a, b) => a.doc === b?.doc && a.current === b.current,
  });
  const caret = doc.maybeChild(current);
  // The caret's block has its tools while it is not in use too, unseen, for the keyboard to reach.
  const ids = [caret === null ? undefined : blockOf(caret).id, hovered, menu?.blockId];
  return [...new Set(ids)].map((id) =>
    id === undefined ? null : (
      <ToolsAt key={id} {...props} id={id} shown={id === hovered || id === menu?.blockId} />
    ),
  );
}
