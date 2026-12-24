import type { KeyboardEvent, ReactNode } from "react";
import { addDays, todayIn, type Metric } from "@dipper/core/browser";
import { ChartLineIcon, ListChecksIcon, SparklesIcon, UserRoundIcon } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { useLoad } from "../../data/load.ts";
import { ACTIONS, type Action } from "./compose-request.tsx";
import type { Chart } from "./compose-attachments.tsx";
import type { Reader } from "./model.ts";
import { matchingPeople } from "./person-matches.ts";

interface Props {
  readonly reader: Reader;
  readonly reply: boolean;
  readonly to: string[];
  readonly text: string;
  readonly busy: boolean;
  readonly allowChart: boolean;
  readonly allowRequest: boolean;
  readonly change: (text: string, chart?: Chart) => void;
  readonly request: (action: Action, text: string) => void;
  readonly send: () => void;
  readonly files: (files: File[]) => void;
}
interface Cursor {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

function active(field: HTMLTextAreaElement): Cursor | undefined {
  const { value, selectionStart: end, selectionEnd } = field;
  if (end !== selectionEnd) {
    return undefined;
  }
  const prefix = value.slice(0, end);
  const match = /(?:^|\s)@([\p{L}\p{N}_ .-]{0,80})$/u.exec(prefix);
  if (!match) {
    return undefined;
  }
  const query = match[1] ?? "";
  // Finishing a sentence after @dev must not select @dev-reed on Enter.
  if (query.endsWith(".")) {
    return undefined;
  }
  return {
    start: end - query.length - 1,
    end: end + (/^(?:[\w-]|[.+](?=[\w-]))*/u.exec(value.slice(end))?.[0].length ?? 0),
    query: query.toLowerCase(),
  };
}

type PickItem =
  | { kind: "mention"; label: string }
  | { kind: "chart"; label: string; measure: string; date: string }
  | { kind: "action"; label: string; action: Action };

function charts(metrics: Metric[], query: string): PickItem[] {
  const term = query.replace(/^charts?(?: |$)/u, "").trim();
  const matches: PickItem[] = [];
  for (const { name, title, date, aliases } of metrics) {
    if (
      date !== undefined &&
      date.length > 0 &&
      `${title} ${name} ${aliases.join(" ")}`.toLowerCase().includes(term)
    ) {
      matches.push({ kind: "chart", label: title, measure: name, date });
    }
  }
  return matches.slice(0, 8);
}

function coworkers(reader: Reader, to: string[], query: string) {
  const people = matchingPeople(
    reader.directory.people.filter(({ email }) => email !== reader.me),
    query,
    to,
  );
  const handles = people.map(({ handle }) => handle);
  if ("dipper".startsWith(query)) {
    handles.unshift("@Dipper");
  }
  const items: PickItem[] = handles
    .slice(0, query ? 8 : 5)
    .map((label) => ({ kind: "mention", label }));
  return items;
}

function options(
  { reader, to, allowChart, allowRequest }: Props,
  metrics: Metric[],
  query: string,
) {
  if (query.endsWith(" ") && reader.directory.people.some((p) => p.handle === `@${query.trim()}`)) {
    return [];
  }
  const items = coworkers(reader, to, query);
  if (allowChart) {
    items.push(...charts(metrics, query));
  }
  if (allowRequest && query.length > 0) {
    for (const action of ["pin", "load", "reload"] as const) {
      if (action.startsWith(query) || "request".startsWith(query)) {
        items.push({ kind: "action", label: ACTIONS[action], action });
      }
    }
  }
  return items;
}

function row(item: PickItem) {
  switch (item.kind) {
    case "mention":
      return item.label === "@Dipper"
        ? { Icon: SparklesIcon, detail: "Ask in this thread" }
        : { Icon: UserRoundIcon, detail: "Mention" };
    case "chart":
      return { Icon: ChartLineIcon, detail: "Chart" };
    case "action":
      return { Icon: ListChecksIcon, detail: "Request" };
  }
}

function Matches({
  reply,
  id,
  items,
  selected,
  choose,
}: {
  readonly reply: boolean;
  readonly id: string;
  readonly items: PickItem[];
  readonly selected: number;
  readonly choose: (item: PickItem) => void;
}) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="Mention or add a chart"
      className={cn(
        "col-span-3 max-h-[min(26dvh,14rem)] overflow-y-auto overscroll-contain",
        reply ? "row-start-1 mb-1 border-b pb-1.5" : "row-start-3 mt-1 border-t pt-1.5",
      )}
    >
      {items.map((item, i) => {
        const { Icon, detail } = row(item);
        return (
          <button
            type="button"
            key={item.kind === "chart" ? item.measure : item.label}
            id={`${id}-${String(i)}`}
            role="option"
            aria-selected={selected === i}
            tabIndex={-1}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left text-[13px] hover:bg-hover",
              selected === i && "bg-sunken",
            )}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => {
              choose(item);
            }}
          >
            <Icon className="size-4 shrink-0 text-fg-2" />
            <span className="truncate font-medium">{item.label}</span>
            <span className="ml-auto shrink-0 text-xs text-fg-2">{detail}</span>
          </button>
        );
      })}
    </div>
  );
}

function fixedChart(reader: Reader, item: Extract<PickItem, { kind: "chart" }>): Chart {
  const to = todayIn(reader.clock.timezone, reader.clock.now);
  return {
    kind: "chart",
    measure: item.measure,
    title: item.label,
    date: item.date,
    from: addDays(to, -29),
    to,
    granularity: "day",
  };
}

function menuKey(
  e: KeyboardEvent<HTMLTextAreaElement>,
  items: PickItem[],
  index: number,
  choose: (item: PickItem) => void,
  move: (i: number) => void,
) {
  const item = items[index];
  if (!item || e.ctrlKey || e.metaKey || e.shiftKey) {
    return false;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    move((index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    return true;
  }
  if (e.key === "Enter" || e.key === "Tab") {
    choose(item);
    return true;
  }
  return false;
}

function insertion(item: PickItem, after: string) {
  return item.kind === "mention" ? item.label + (/^[\s,.:;?!]/.test(after) ? "" : " ") : "";
}

// Restore the insertion point in the same commit as the controlled value.
// Waiting for a frame can move the caret back over the next keystrokes.
function useInsertionPoint() {
  const field = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const at = caretRef.current;
    if (at !== undefined) {
      caretRef.current = undefined;
      field.current?.focus();
      field.current?.setSelectionRange(at, at);
    }
  });
  return { field, caretRef };
}

function usePicker(props: Props) {
  const { reader, text, change, request } = props;
  const { field, caretRef } = useInsertionPoint();
  useLayoutEffect(() => {
    if (!props.reply && window.matchMedia("(pointer: fine)").matches) {
      field.current?.focus({ preventScroll: true });
    }
  }, [field, props.reply]);
  const id = useId();
  const [cursor, setCursor] = useState<Cursor>();
  const [selected, setSelected] = useState(0);
  const read = useCallback(async () => reader.api.listMetrics(), [reader.api]);
  const load = useLoad(cursor && props.allowChart ? read : undefined);
  const metrics = load.state === "loaded" ? load.value.metrics : [];
  const items = cursor && text[cursor.start] === "@" ? options(props, metrics, cursor.query) : [];
  const index = selected < items.length ? selected : 0;
  useLayoutEffect(() => {
    if (cursor) {
      document.getElementById(id)?.scrollTo({ top: 0 });
    }
  }, [cursor, id]);
  const choose = (item: PickItem) => {
    if (!cursor) {
      return;
    }
    const before = text.slice(0, cursor.start);
    const after = text.slice(cursor.end);
    const insert = insertion(item, after);
    const next = before + insert + after;
    setCursor(undefined);
    if (item.kind === "action") {
      request(item.action, next);
      return;
    }
    caretRef.current =
      before.length + insert.length + (item.kind === "mention" && after.startsWith(" ") ? 1 : 0);
    change(next, item.kind === "chart" ? fixedChart(reader, item) : undefined);
  };
  const move = (i: number) => {
    setSelected(i);
    document.getElementById(`${id}-${String(i)}`)?.scrollIntoView({ block: "nearest" });
  };
  const update = (element: HTMLTextAreaElement) => {
    setCursor(active(element));
    setSelected(0);
  };

  return { field, id, cursor, setCursor, update, index, choose, move, items };
}

export function MentionField(props: Props): ReactNode {
  const { text, reply, busy, change, send, files } = props;
  const { field, id, cursor, setCursor, update, index, choose, move, items } = usePicker(props);
  return (
    <>
      {items.length ? <Matches {...{ id, items, choose, reply }} selected={index} /> : null}
      <textarea
        ref={field}
        aria-label={reply ? "Reply" : "Message"}
        value={text}
        disabled={busy}
        aria-autocomplete="list"
        aria-controls={items.length ? id : undefined}
        aria-activedescendant={items.length ? `${id}-${String(index)}` : undefined}
        placeholder={
          reply
            ? "Reply or type @ for people and charts…"
            : "Message or type @ for people and charts…"
        }
        rows={1}
        maxLength={20000}
        className="col-start-2 row-start-2 field-sizing-content max-h-40 min-h-9 w-full min-w-0 resize-none bg-transparent px-1 py-2 text-base leading-5 outline-none placeholder:text-fg-3 md:text-[14.5px]"
        onChange={(e) => {
          change(e.currentTarget.value);
          update(e.currentTarget);
        }}
        onClick={(e) => {
          update(e.currentTarget);
        }}
        onBlur={() => {
          setCursor(undefined);
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            files(Array.from(e.clipboardData.files));
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) {
            return;
          }
          if (e.key === "Escape" && cursor) {
            e.preventDefault();
            e.stopPropagation();
            setCursor(undefined);
          } else if (menuKey(e, items, index, choose, move)) {
            e.preventDefault();
          } else if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            send();
          } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
            setCursor(undefined);
          }
        }}
      />
    </>
  );
}
