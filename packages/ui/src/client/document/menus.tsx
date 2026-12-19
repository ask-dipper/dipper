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
import { useState, type KeyboardEvent, type ReactNode } from "react";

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
  readonly label: string;
  readonly hint?: string;
  readonly keywords: string;
  readonly icon: LucideIcon;
}

const BASE_OPTIONS: readonly SlashOption[] = [
  { kind: "text", label: "Text", keywords: "text paragraph", icon: TypeIcon },
  {
    kind: "heading1",
    label: "Heading 1",
    hint: "#",
    keywords: "heading h1 title",
    icon: Heading1Icon,
  },
  {
    kind: "heading2",
    label: "Heading 2",
    hint: "##",
    keywords: "heading h2 section",
    icon: Heading2Icon,
  },
  {
    kind: "heading3",
    label: "Heading 3",
    hint: "###",
    keywords: "heading h3 subheading",
    icon: Heading3Icon,
  },
  {
    kind: "bullet",
    label: "Bulleted list",
    hint: "-",
    keywords: "bullet list unordered",
    icon: ListIcon,
  },
  {
    kind: "numbered",
    label: "Numbered list",
    hint: "1.",
    keywords: "numbered list ordered",
    icon: ListOrderedIcon,
  },
  {
    kind: "divider",
    label: "Divider",
    hint: "---",
    keywords: "divider rule hr line",
    icon: MinusIcon,
  },
];

const ASK_OPTION: SlashOption = {
  kind: "ask",
  label: "Ask Dipper",
  keywords: "ask dipper chart table ai",
  icon: SparklesIcon,
};

const FROM_APP_OPTION: SlashOption = {
  kind: "from_app",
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

function SlashOptions({
  choices,
  selected,
  onHover,
  onPick,
}: {
  readonly choices: readonly SlashOption[];
  readonly selected: number;
  readonly onHover: (index: number) => void;
  readonly onPick: (kind: SlashAction) => void;
}): ReactNode {
  if (choices.length === 0) {
    return <span className="doc-menu-empty">No blocks found. Try “heading” or “list”.</span>;
  }
  return choices.map((item, index) => {
    const Icon = item.icon;
    return (
      <button
        key={item.kind}
        type="button"
        role="option"
        aria-selected={index === selected}
        onMouseEnter={() => {
          onHover(index);
        }}
        onClick={() => {
          onPick(item.kind);
        }}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        <span>{item.label}</span>
        {item.hint !== undefined ? <span className="doc-menu-hint">{item.hint}</span> : null}
      </button>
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

/** Searchable `/` block menu with keyboard navigation (ArrowUp/ArrowDown/Enter/Escape). */
export function SlashMenu({
  above,
  canAsk,
  canImport,
  onPick,
  onClose,
}: SlashMenuProps): ReactNode {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const dataOptions = [...(canImport ? [FROM_APP_OPTION] : []), ...(canAsk ? [ASK_OPTION] : [])];
  const all = [...dataOptions, ...BASE_OPTIONS];
  const trimmed = query.trim().toLowerCase();
  const choices = trimmed === "" ? all : all.filter((item) => matchesOption(item, trimmed));
  const selected = Math.min(active, Math.max(0, choices.length - 1));

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && choices[selected] !== undefined) {
      event.preventDefault();
      onPick(choices[selected].kind);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && choices.length > 0) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((selected + step + choices.length) % choices.length);
    }
  }

  return (
    <div
      className="doc-menu"
      data-above={above ? "true" : undefined}
      role="listbox"
      aria-label="Insert block"
    >
      <input
        ref={(input) => {
          input?.focus({ preventScroll: true });
        }}
        placeholder="Search blocks…"
        aria-label="Search blocks"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={handleKeyDown}
      />
      <SlashOptions choices={choices} selected={selected} onHover={setActive} onPick={onPick} />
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

/** Actions opened from a block's six-dot handle. */
export function BlockActionsMenu({
  above,
  canAsk,
  isComponent,
  hasAside,
  canMoveUp,
  canMoveDown,
  onAskBlock,
  onEditComponent,
  onToggleAside,
  onDuplicate,
  onMoveUp,
  onMoveDown,
  onDelete,
}: BlockActionsMenuProps): ReactNode {
  return (
    <div
      className="doc-menu"
      data-above={above ? "true" : undefined}
      role="menu"
      aria-label="Block actions"
    >
      {canAsk ? (
        <button type="button" role="menuitem" onClick={onAskBlock}>
          <SparklesIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Ask Dipper
        </button>
      ) : null}
      {isComponent ? (
        <ComponentActionItems
          hasAside={hasAside}
          onEditComponent={onEditComponent}
          onToggleAside={onToggleAside}
        />
      ) : null}
      <button type="button" role="menuitem" onClick={onDuplicate}>
        <CopyIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        Duplicate
      </button>
      {canMoveUp ? (
        <button type="button" role="menuitem" onClick={onMoveUp}>
          <ArrowUpIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Move up
        </button>
      ) : null}
      {canMoveDown ? (
        <button type="button" role="menuitem" onClick={onMoveDown}>
          <ArrowDownIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          Move down
        </button>
      ) : null}
      <button type="button" role="menuitem" onClick={onDelete}>
        <Trash2Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        Delete
      </button>
    </div>
  );
}
