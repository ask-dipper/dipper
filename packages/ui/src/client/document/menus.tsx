// Slash block-insertion menu and six-dot block actions menu for document Notebook mode.
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  Columns2Icon,
  CopyIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ListIcon,
  ListOrderedIcon,
  MinusIcon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
  TypeIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type SlashAction =
  | "text"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bullet"
  | "numbered"
  | "divider"
  | "from_app"
  | "ask";

interface SlashOption {
  readonly kind: SlashAction;
  readonly group: "data" | "writing";
  readonly label: string;
  readonly hint?: string;
  readonly keywords: string;
  readonly icon: LucideIcon;
}

const BASE_OPTIONS: readonly SlashOption[] = [
  { kind: "text", group: "writing", label: "Text", keywords: "text paragraph", icon: TypeIcon },
  {
    kind: "heading1",
    group: "writing",
    label: "Heading 1",
    hint: "#",
    keywords: "heading h1 title",
    icon: Heading1Icon,
  },
  {
    kind: "heading2",
    group: "writing",
    label: "Heading 2",
    hint: "##",
    keywords: "heading h2 section",
    icon: Heading2Icon,
  },
  {
    kind: "heading3",
    group: "writing",
    label: "Heading 3",
    hint: "###",
    keywords: "heading h3 subheading",
    icon: Heading3Icon,
  },
  {
    kind: "bullet",
    group: "writing",
    label: "Bulleted list",
    hint: "-",
    keywords: "bullet list unordered",
    icon: ListIcon,
  },
  {
    kind: "numbered",
    group: "writing",
    label: "Numbered list",
    hint: "1.",
    keywords: "numbered list ordered",
    icon: ListOrderedIcon,
  },
  {
    kind: "divider",
    group: "writing",
    label: "Divider",
    hint: "---",
    keywords: "divider rule hr line",
    icon: MinusIcon,
  },
];

const ASK_OPTION: SlashOption = {
  kind: "ask",
  group: "data",
  label: "Ask Dipper",
  keywords: "ask dipper chart table ai",
  icon: SparklesIcon,
};

const FROM_APP_OPTION: SlashOption = {
  kind: "from_app",
  group: "data",
  label: "From another app",
  keywords: "from another app chart table kpi import reuse copy",
  icon: ArrowUpRightIcon,
};

function matchesOption(item: SlashOption, query: string): boolean {
  return (
    item.label.toLowerCase().includes(query) ||
    item.keywords.includes(query) ||
    (item.hint !== undefined && item.hint.includes(query))
  );
}

function SlashOptionRow({
  item,
  optionId,
  active,
  onHover,
  onPick,
}: {
  readonly item: SlashOption;
  readonly optionId: string;
  readonly active: boolean;
  readonly onHover: () => void;
  readonly onPick: () => void;
}): ReactNode {
  const Icon = item.icon;
  return (
    <button
      id={optionId}
      type="button"
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onClick={onPick}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
      <span>{item.label}</span>
      {item.hint !== undefined ? <span className="doc-menu-hint">{item.hint}</span> : null}
    </button>
  );
}

function SlashOptions({
  listId,
  choices,
  selected,
  onHover,
  onPick,
}: {
  readonly listId: string;
  readonly choices: readonly SlashOption[];
  readonly selected: number;
  readonly onHover: (index: number) => void;
  readonly onPick: (kind: SlashAction) => void;
}): ReactNode {
  if (choices.length === 0) {
    return <span className="doc-menu-empty">No blocks found. Try “heading” or “list”.</span>;
  }
  return choices.map((item, index) => {
    const prev = choices[index - 1];
    const showGroup = prev === undefined || prev.group !== item.group;
    return (
      <div key={item.kind}>
        {showGroup ? (
          <div className="doc-menu-group" aria-hidden="true">
            {item.group === "data" ? "Live data" : "Writing"}
          </div>
        ) : null}
        <SlashOptionRow
          item={item}
          optionId={`${listId}-${item.kind}`}
          active={index === selected}
          onHover={() => {
            onHover(index);
          }}
          onPick={() => {
            onPick(item.kind);
          }}
        />
      </div>
    );
  });
}

export interface SlashMenuProps {
  readonly above: boolean;
  readonly canAsk: boolean;
  readonly canImport: boolean;
  readonly onPick: (kind: SlashAction) => void;
  readonly onClose: () => void;
}

interface ComboboxSearchProps {
  readonly listId: string;
  readonly activeId: string | undefined;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly query: string;
  readonly count: number;
  readonly selected: number;
  readonly onQueryChange: (value: string) => void;
  readonly onMove: (index: number) => void;
  readonly onCommit: () => void;
  readonly onEscape: () => void;
}

/** Shared searchable combobox input with mount focus, active-option scroll, and Arrow/Enter/Esc. */
export function ComboboxSearch(p: ComboboxSearchProps): ReactNode {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (p.activeId !== undefined) {
      document.getElementById(p.activeId)?.scrollIntoView({ block: "nearest" });
    }
  }, [p.activeId]);

  return (
    <input
      ref={inputRef}
      role="combobox"
      aria-expanded="true"
      aria-controls={p.listId}
      aria-activedescendant={p.activeId}
      aria-autocomplete="list"
      placeholder={p.placeholder}
      aria-label={p.ariaLabel}
      value={p.query}
      onChange={(event) => {
        p.onQueryChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          p.onEscape();
        } else if (event.key === "Enter" && p.count > 0) {
          event.preventDefault();
          p.onCommit();
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && p.count > 0) {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          p.onMove((p.selected + step + p.count) % p.count);
        }
      }}
    />
  );
}

/** Searchable `/` block menu with combobox/listbox ARIA and keyboard navigation. */
export function SlashMenu({
  above,
  canAsk,
  canImport,
  onPick,
  onClose,
}: SlashMenuProps): ReactNode {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const dataOptions = [...(canImport ? [FROM_APP_OPTION] : []), ...(canAsk ? [ASK_OPTION] : [])];
  const all = [...dataOptions, ...BASE_OPTIONS];
  const trimmed = query.trim().toLowerCase();
  const choices = trimmed === "" ? all : all.filter((item) => matchesOption(item, trimmed));
  const selected = Math.min(active, Math.max(0, choices.length - 1));
  const activeOption = choices[selected];
  const activeId = activeOption === undefined ? undefined : `${listId}-${activeOption.kind}`;

  return (
    <div className="doc-menu" data-above={above ? "true" : undefined}>
      <ComboboxSearch
        listId={listId}
        activeId={activeId}
        placeholder="Search blocks…"
        ariaLabel="Search blocks"
        query={query}
        count={choices.length}
        selected={selected}
        onQueryChange={(value) => {
          setQuery(value);
          setActive(0);
        }}
        onMove={setActive}
        onCommit={() => {
          if (activeOption !== undefined) {
            onPick(activeOption.kind);
          }
        }}
        onEscape={onClose}
      />
      <div id={listId} role="listbox" aria-label="Insert block">
        <SlashOptions
          listId={listId}
          choices={choices}
          selected={selected}
          onHover={setActive}
          onPick={onPick}
        />
      </div>
    </div>
  );
}

export interface BlockActionsMenuProps {
  readonly above: boolean;
  readonly canAsk: boolean;
  readonly isComponent: boolean;
  readonly hasAside: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onAskBlock: () => void;
  readonly onEditComponent: () => void;
  readonly onToggleAside: () => void;
  readonly onDuplicate: () => void;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

function ComponentActionItems({
  hasAside,
  onEditComponent,
  onToggleAside,
}: Pick<BlockActionsMenuProps, "hasAside" | "onEditComponent" | "onToggleAside">): ReactNode {
  return (
    <>
      <button type="button" role="menuitem" onClick={onEditComponent}>
        <PencilIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        Edit formatting
      </button>
      <button type="button" role="menuitem" onClick={onToggleAside}>
        <Columns2Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        {hasAside ? "Remove commentary" : "Add commentary"}
      </button>
    </>
  );
}

function moveMenuFocus(menu: HTMLDivElement, key: string): boolean {
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  if (items.length === 0) {
    return false;
  }
  const current = items.findIndex((item) => item === document.activeElement);
  let next: number;
  if (key === "ArrowDown") {
    next = current === -1 ? 0 : (current + 1) % items.length;
  } else if (key === "ArrowUp") {
    next = current <= 0 ? items.length - 1 : current - 1;
  } else if (key === "Home") {
    next = 0;
  } else if (key === "End") {
    next = items.length - 1;
  } else {
    return false;
  }
  items[next]?.focus();
  return true;
}

/** Actions opened from a block's six-dot handle, with keyboard roving focus and Escape dismissal. */
export function BlockActionsMenu(p: BlockActionsMenuProps): ReactNode {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, []);

  const hasContentActions = p.canAsk || p.isComponent;

  return (
    <div
      ref={menuRef}
      className="doc-menu"
      data-above={p.above ? "true" : undefined}
      role="menu"
      aria-label="Block actions"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          p.onClose();
        } else if (menuRef.current !== null && moveMenuFocus(menuRef.current, event.key)) {
          event.preventDefault();
        }
      }}
    >
      {p.canAsk ? (
        <button type="button" role="menuitem" onClick={p.onAskBlock}>
          <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Ask Dipper
        </button>
      ) : null}
      {p.isComponent ? (
        <ComponentActionItems
          hasAside={p.hasAside}
          onEditComponent={p.onEditComponent}
          onToggleAside={p.onToggleAside}
        />
      ) : null}
      {hasContentActions ? <div className="doc-menu-sep" role="separator" /> : null}
      <button type="button" role="menuitem" onClick={p.onDuplicate}>
        <CopyIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        Duplicate
      </button>
      {p.canMoveUp ? (
        <button type="button" role="menuitem" onClick={p.onMoveUp}>
          <ArrowUpIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Move up
        </button>
      ) : null}
      {p.canMoveDown ? (
        <button type="button" role="menuitem" onClick={p.onMoveDown}>
          <ArrowDownIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Move down
        </button>
      ) : null}
      <div className="doc-menu-sep" role="separator" />
      <button type="button" role="menuitem" className="doc-menu-danger" onClick={p.onDelete}>
        <Trash2Icon aria-hidden="true" className="size-4 shrink-0" />
        Delete
      </button>
    </div>
  );
}
