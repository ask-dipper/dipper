// What floats over the blocks of a Notebook page: the handles beside the block under the pointer
// and the one with the caret, and the menus those open. The words themselves are the editor's.
import type { AppOp, DocumentBlock } from "@dipper/core/browser";
import { NodeSelection } from "@tiptap/pm/state";
import { useEditorState, type Editor } from "@tiptap/react";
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
import { useEffect, useState, type ReactNode } from "react";
import {
  blockAttributes,
  blockOf,
  blocksOf,
  findBlock,
  hasWords,
  idOf,
} from "./document-schema.ts";
import type { SelectedSourceComponent } from "./from-app-dialog.tsx";
import { BlockActionsMenu, SlashMenu, type MenuAction, type SlashAction } from "./menus.tsx";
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
  /** Moves a block to before the one at an index. */
  readonly drop: (blockId: string, index: number) => void;
  readonly toggleAside: (blockId: string) => void;
  readonly openImport: (blockId: string) => void;
  readonly closeImport: () => void;
  readonly confirmImport: (picked: SelectedSourceComponent) => void;
  /** Puts back what the notice says went, and leaves the page where it is scrolled. */
  readonly undoRemoval: () => void;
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

type BlockToolProps = BlockToolsProps & {
  readonly block: DocumentBlock;
  readonly drag: BlockDrag;
};

/** Where a dragged block would land: before the block at `index`, drawn as a line at `top`. */
interface Landing {
  readonly index: number;
  readonly top: number;
}

/** The gap between blocks nearest the pointer, which may be beside the page and not over it. */
function landingAt({ view: { dom } }: Editor, y: number): Landing {
  const rows = [...dom.querySelectorAll(":scope > [data-block]")];
  let bottom = 0;
  for (const [index, row] of rows.entries()) {
    if (row instanceof HTMLElement) {
      const { top, height } = row.getBoundingClientRect();
      if (y < top + height / 2) {
        return { index, top: index === 0 ? row.offsetTop - 7 : (bottom + row.offsetTop) / 2 };
      }
      bottom = row.offsetTop + row.offsetHeight;
    }
  }
  return { index: rows.length, top: bottom + 7 };
}

/** Drags a block by its handle to between two others, anywhere across the window. */
function useBlockDrag({ editor, drop }: DocumentEditing) {
  const [dragged, setDragged] = useState<string>();
  const [landing, setLanding] = useState<Landing>();
  const end = (): void => {
    setDragged(undefined);
    setLanding(undefined);
  };
  useEffect(() => {
    if (dragged === undefined) {
      return undefined;
    }
    const onDrag = (event: DragEvent): void => {
      // The editor would take the drop as text.
      event.preventDefault();
      event.stopPropagation();
      const next = landingAt(editor, event.clientY);
      if (event.type === "drop") {
        drop(dragged, next.index);
        end();
      } else {
        setLanding((last) => (last?.top === next.top ? last : next));
      }
    };
    window.addEventListener("dragover", onDrag, true);
    window.addEventListener("drop", onDrag, true);
    return () => {
      window.removeEventListener("dragover", onDrag, true);
      window.removeEventListener("drop", onDrag, true);
    };
  });
  const start = (id: string, data: DataTransfer): void => {
    const at = findBlock(editor.state.doc, id);
    const row = at === undefined ? null : editor.view.nodeDOM(at.pos);
    data.effectAllowed = "move";
    data.setData("text/plain", id);
    if (row instanceof Element) {
      data.setDragImage(row, 0, 0);
    }
    setDragged(id);
  };
  return { dragged, landing, start, end };
}

type BlockDrag = ReturnType<typeof useBlockDrag>;

function Handles({ block, editing, drag }: BlockToolProps): ReactNode {
  const { menu, openMenu, closeMenu } = editing;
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
          drag.start(block.id, event.dataTransfer);
        }}
        onDragEnd={drag.end}
        onClick={() => {
          openMenu(block.id, "actions");
        }}
      >
        <GripVerticalIcon aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function componentActions(
  { id, component, aside }: Extract<DocumentBlock, { type: "component" }>,
  { editing, onEditComponent }: BlockToolProps,
): MenuAction[] {
  return [
    {
      label: "Edit formatting",
      icon: PencilIcon,
      run: () => {
        onEditComponent(component.id, component.title ?? component.id);
        editing.closeMenu();
      },
    },
    {
      label: aside === undefined ? "Add commentary" : "Remove commentary",
      icon: Columns2Icon,
      run: () => {
        editing.toggleAside(id);
      },
    },
  ];
}

/** The menu's items: what the block holds, then where it stands, then its removal. */
function actionGroups(props: BlockToolProps): MenuAction[][] {
  const { block, editing, canAsk } = props;
  const { id } = block;
  const { doc } = editing.editor.state;
  const index = findBlock(doc, id)?.index ?? 0;
  const move = (label: string, icon: LucideIcon, by: -1 | 1): MenuAction => ({
    label,
    icon,
    run: () => {
      editing.move(id, by);
    },
  });
  const ask: MenuAction = {
    label: "Ask Dipper",
    icon: SparklesIcon,
    run: () => {
      editing.askAbout(id);
    },
  };
  const content = [
    ...(canAsk ? [ask] : []),
    ...(block.type === "component" ? componentActions(block, props) : []),
  ];
  const place = [
    {
      label: "Duplicate",
      icon: CopyIcon,
      run: () => {
        editing.duplicate(id);
      },
    },
    ...(index > 0 ? [move("Move up", ArrowUpIcon, -1)] : []),
    ...(index < doc.childCount - 1 ? [move("Move down", ArrowDownIcon, 1)] : []),
  ];
  const remove: MenuAction = {
    label: "Delete",
    icon: Trash2Icon,
    danger: true,
    run: () => {
      editing.remove(id);
    },
  };
  return [content, place, [remove]].filter((group) => group.length > 0);
}

function OpenMenu(props: BlockToolProps): ReactNode {
  const { block, editing, canAsk, canImport } = props;
  const { menu } = editing;
  if (menu?.blockId !== block.id) {
    return null;
  }
  return menu.kind === "actions" ? (
    <BlockActionsMenu
      above={menu.above}
      groups={actionGroups(props)}
      onClose={() => {
        editing.closeMenu(true);
      }}
    />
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
}: Omit<BlockToolProps, "block"> & { readonly id: string; readonly shown: boolean }): ReactNode {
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

export function BlockTools({
  near,
  ...props
}: BlockToolsProps & { readonly near: string | undefined }): ReactNode {
  const { editor, menu } = props.editing;
  const drag = useBlockDrag(props.editing);
  useHeightChanges(editor);
  const { doc, current } = useEditorState({
    editor,
    // The document is here so that a change to it lays the tools out again.
    selector: ({ editor: { state } }) => {
      const { selection } = state;
      const { $from, $head } = selection;
      return {
        doc: state.doc,
        current: (selection instanceof NodeSelection ? $from : $head).index(0),
      };
    },
    equalityFn: (a, b) => a.doc === b?.doc && a.current === b.current,
  });
  const caret = doc.maybeChild(current);
  // The block with the caret has its tools while it is not in use too, unseen, and last, so that
  // Shift+Tab from the words goes to them. A page with no words for a caret has them all. A dragged
  // block keeps the handle that is being dragged.
  const inUse = [near, menu?.blockId, drag.dragged];
  const ids = hasWords(doc)
    ? [...inUse, caret === null ? undefined : idOf(caret)]
    : [...inUse, ...blocksOf(doc).map(({ id }) => id)];
  const tools = [...new Set(ids)].map((id) =>
    id === undefined ? null : (
      <ToolsAt
        key={id}
        {...props}
        drag={drag}
        id={id}
        shown={id === near || id === menu?.blockId}
      />
    ),
  );
  return (
    <>
      {tools}
      {drag.landing === undefined ? null : (
        <div className="doc-landing" style={{ top: drag.landing.top }} />
      )}
    </>
  );
}
