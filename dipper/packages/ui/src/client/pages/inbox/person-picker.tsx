import type { ClipboardEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import type { InboxPeople } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { choicesFor, pastedPeople, type Coworker } from "./person-matches.ts";

interface ChooseProps {
  readonly directory: InboxPeople;
  readonly omit: readonly string[];
  readonly selected: string[];
  readonly onChange: (people: string[]) => void;
  readonly label: string;
  readonly me?: string;
  readonly initialSearch?: string;
  readonly onPending: (pending: boolean, query: string) => void;
}

function initials(person: Coworker) {
  return person.handle.slice(1, 2).toUpperCase();
}

interface ResultsProps {
  readonly list: string;
  readonly field: RefObject<HTMLInputElement | null>;
  readonly side: "top" | "bottom";
  readonly matches: Coworker[];
  readonly empty: string;
  readonly index: number;
  readonly pick: (person: Coworker) => void;
}

const LIMIT = 6;

function keepFocus(event: Event) {
  event.preventDefault();
}

function usePopover(field: ResultsProps["field"]) {
  const [open, change] = useState(false);
  const [side, setSide] = useState<"top" | "bottom">("bottom");
  const setOpen = (next: boolean) => {
    if (next && field.current) {
      const { top, bottom } = field.current.getBoundingClientRect();
      // Pick the roomier side before filtering. A short "no matches" row can
      // otherwise cap the next result at less than one full address.
      setSide(top > window.innerHeight - bottom ? "top" : "bottom");
    }
    change(next);
  };
  return { open, setOpen, side };
}

function Results({ list, field, side, matches, empty, index, pick }: ResultsProps) {
  return (
    <PopoverContent
      align="start"
      side={side}
      collisionPadding={8}
      id={list}
      role="listbox"
      aria-label="Coworkers"
      className="max-h-[min(17rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] overflow-y-auto overscroll-contain p-1"
      onOpenAutoFocus={keepFocus}
      onCloseAutoFocus={keepFocus}
      onInteractOutside={(e) => {
        if (e.target === field.current) {
          e.preventDefault();
        }
      }}
    >
      {matches.slice(0, LIMIT).map((person, i) => (
        <button
          key={person.email}
          type="button"
          role="option"
          id={`${list}-${String(i)}`}
          tabIndex={-1}
          aria-selected={i === index}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left hover:bg-hover",
            i === index && "bg-selected",
          )}
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => {
            pick(person);
          }}
        >
          <span
            aria-hidden
            className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-tint text-[13px] font-semibold text-brand-strong"
          >
            {initials(person)}
          </span>
          <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 text-[13px] wrap-anywhere">
            <span className="font-medium">{person.handle}</span>
            <span className="text-fg-2">{person.email}</span>
          </span>
        </button>
      ))}
      {!matches.length ? (
        <p role="status" className="p-2 text-[13px] text-fg-2">
          {empty}
        </p>
      ) : null}
      {matches.length > LIMIT ? (
        <p className="px-2.5 py-1.5 text-xs text-fg-2">Type more to narrow the list.</p>
      ) : null}
    </PopoverContent>
  );
}

function Chosen({
  selected,
  directory,
  remove,
}: Pick<ChooseProps, "selected" | "directory"> & {
  readonly remove: (email: string) => void;
}) {
  const [show, setShow] = useState(false);
  const all = show || selected.length <= 3;
  const visible = all ? selected : selected.slice(-2);
  const handles = new Map(directory.people.map(({ email, handle }) => [email, handle]));
  return (
    <>
      <div
        aria-live="polite"
        className={
          show
            ? "flex max-h-32 w-full min-w-0 flex-wrap gap-1 overflow-y-auto overscroll-contain"
            : "contents"
        }
      >
        {visible.map((email) => {
          const handle = handles.get(email) ?? email;
          return (
            <span
              key={email}
              title={email}
              className="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-control bg-sunken pl-2 text-[13px] font-medium"
            >
              <span className="truncate">{handle}</span>
              <button
                type="button"
                aria-label={`Remove ${handle}`}
                className="grid size-7 shrink-0 place-items-center rounded-control text-fg-2 hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  remove(email);
                }}
              >
                <XIcon className="size-3.5" />
              </button>
            </span>
          );
        })}
      </div>
      {selected.length > 3 ? (
        <button
          type="button"
          aria-expanded={show}
          className="h-7 shrink-0 rounded-control px-2 text-[13px] font-medium text-fg-2 hover:bg-hover"
          onClick={() => {
            setShow(!show);
          }}
        >
          {show ? "Show fewer" : `+${String(selected.length - visible.length)} more`}
        </button>
      ) : null}
    </>
  );
}

function useFilter(
  { directory, omit, selected, onChange, onPending, initialSearch }: ChooseProps,
  setOpen: (value: boolean) => void,
  setActive: (index: number) => void,
) {
  const [query, setQuery] = useState(initialSearch ?? "");
  const [problem, setProblem] = useState<string>();
  const change = (value: string) => {
    setProblem(undefined);
    setQuery(value);
    onPending(Boolean(value.trim()), value);
    setActive(value.trim().replace(/^@/u, "") ? 0 : -1);
  };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const target = e.currentTarget;
    if (target.selectionStart !== 0 || target.selectionEnd !== target.value.length) {
      return;
    }
    const value = e.clipboardData.getData("text/plain");
    const batch = pastedPeople(directory.people, value, omit);
    if (!batch) {
      return;
    }
    e.preventDefault();
    if ("problem" in batch) {
      change(value);
      setProblem(batch.problem);
      setOpen(true);
    } else {
      onChange([...new Set([...selected, ...batch.emails])]);
      change("");
      setOpen(false);
    }
  };
  return { query, change, problem, paste };
}

function usePeople(props: ChooseProps) {
  const { selected, onChange, directory, omit, me } = props;
  const list = useId();
  const field = useRef<HTMLInputElement>(null);
  const { open, setOpen, side } = usePopover(field);
  const [active, setActive] = useState(-1);
  const { query, change, problem, paste } = useFilter(props, setOpen, setActive);
  const { matches, empty } = choicesFor(directory.people, selected, omit, query, me);
  const count = Math.min(LIMIT, matches.length);
  const index = active < count ? active : 0;
  useLayoutEffect(() => {
    if (!open || index < 0) {
      return undefined;
    }
    // The popover mounts in a portal and positions the list after this commit.
    const frame = requestAnimationFrame(() => {
      document.getElementById(`${list}-${String(index)}`)?.scrollIntoView({ block: "nearest" });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open, list, index, query]);
  const clear = () => {
    setOpen(false);
    change("");
  };
  const pick = (person: Coworker) => {
    onChange([...selected, person.email]);
    field.current?.focus();
    clear();
  };
  const remove = (email: string) => {
    onChange(selected.filter((item) => item !== email));
    field.current?.focus();
    setOpen(false);
  };
  const move = (step: number) => {
    const start = open && index >= 0 ? index : step === 1 ? -1 : 0;
    const next = (start + step + count) % count;
    setOpen(true);
    setActive(next);
  };
  return {
    list,
    field,
    query,
    change,
    side,
    open,
    setOpen,
    clear,
    matches: problem === undefined ? matches : [],
    empty: problem ?? empty,
    paste,
    index,
    pick,
    remove,
    move,
  };
}

type Picker = ReturnType<typeof usePeople>;

function pickWithKey(e: KeyboardEvent<HTMLInputElement>, menu: Picker) {
  const person = menu.matches[menu.index];
  if (!menu.open || !person) {
    return;
  }
  if (e.key === "Enter" || e.key === ",") {
    e.preventDefault();
    menu.pick(person);
  } else if (e.key === "Tab" && !e.shiftKey && menu.matches.length === 1 && menu.query.trim()) {
    menu.pick(person);
  }
}

function keyDown(e: KeyboardEvent<HTMLInputElement>, menu: Picker, last: string | undefined) {
  if (e.nativeEvent.isComposing) {
    return;
  }
  if (e.key === "Escape" && (menu.open || menu.query)) {
    e.preventDefault();
    e.stopPropagation();
    menu.clear();
    return;
  }
  if (e.key === "Backspace" && !menu.query && last !== undefined && !e.repeat) {
    e.preventDefault();
    menu.remove(last);
    return;
  }
  navigate(e, menu);
}

function navigate(e: KeyboardEvent<HTMLInputElement>, menu: Picker) {
  if (menu.matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    e.preventDefault();
    menu.move(e.key === "ArrowDown" ? 1 : -1);
  } else {
    pickWithKey(e, menu);
  }
}

function SearchField({
  id,
  menu,
  selected,
}: {
  readonly id: string;
  readonly menu: Picker;
  readonly selected: string[];
}) {
  const { list, field, open, setOpen, query, matches, index } = menu;
  return (
    <input
      ref={field}
      id={id}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      role="combobox"
      aria-expanded={open}
      aria-controls={open ? list : undefined}
      aria-autocomplete="list"
      aria-activedescendant={open && matches[index] ? `${list}-${String(index)}` : undefined}
      placeholder={selected.length ? "Add people…" : "Search by name or email"}
      className="h-7 min-w-0 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-fg-3 md:text-sm"
      value={query}
      onFocus={() => {
        setOpen(true);
      }}
      onClick={() => {
        setOpen(true);
      }}
      onChange={(e) => {
        menu.change(e.target.value);
        setOpen(true);
      }}
      onPaste={menu.paste}
      onKeyDown={(e) => {
        keyDown(e, menu, selected.at(-1));
      }}
    />
  );
}

export function People(props: ChooseProps): ReactNode {
  const { label, selected, directory } = props;
  const menu = usePeople(props);
  const { list, field, query, side, open, setOpen, matches, empty, index, pick, remove } = menu;
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-1 rounded-control border border-input bg-card px-2 py-1 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
            <Chosen {...{ selected, directory, remove }} />
            <div className="flex min-w-28 flex-1 items-center">
              <SearchField {...{ id, menu, selected }} />
              {query ? (
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded-control text-fg-2 hover:bg-hover"
                  aria-label="Clear search"
                  onClick={() => {
                    field.current?.focus();
                    menu.clear();
                  }}
                >
                  <XIcon className="size-4" />
                </button>
              ) : null}
            </div>
          </div>
        </PopoverAnchor>
        <Results {...{ list, field, side, matches, empty, index, pick }} />
      </Popover>
      {!open && query.trim() ? (
        <p role="status" className="text-[13px] text-fg-2">
          Choose a person or clear the search.
        </p>
      ) : null}
    </div>
  );
}
