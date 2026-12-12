// The search box, open (concept/interface.md, "Search"): type to find an app, a metric, or an
// action, move with the arrow keys, and open with Enter. With the chat, each skill the person can
// run is an action too. With the chat, the first row always asks
// Dipper what was typed, or opens the chat before anything is. Enter opens the best match when
// something matches, and asks when nothing does or nothing is typed yet; the ask row is one key
// up. Without the chat, Enter opens the first match. An action with questions, such as a skill
// with inputs, asks them in the box before it runs. The box opens over the top bar's
// search box, so it reads as that box folding out.
import { pathOf } from "@dipper/core/browser";
import { useMemo, useState, type ReactNode } from "react";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandList,
} from "../../../vendor/shadcn/command.tsx";
import { Dialog, DialogContent, DialogTitle } from "../../../vendor/shadcn/dialog.tsx";
import { Kbd } from "../../navigation/kbd.tsx";
import { navigate } from "../../navigation/router.tsx";
import { useSearchData, type SearchApi, type SearchLoad } from "./data.ts";
import { ActionInputs } from "./inputs.tsx";
import { usePins } from "./pins.ts";
import { rowKey, searchResults, type Action, type Group, type Row } from "./results.ts";
import { AskRow, SearchRow } from "./rows.tsx";
import { skillActions } from "./skill-actions.ts";

/** What the box says before anything is typed, without the chat and with it. */
export const SEARCH_PROMPT = "Search apps and metrics…";
export const ASK_PROMPT = "Ask dipper or search…";

const HEADING =
  "p-0 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-fg-3 [&_[cmdk-group-heading]]:uppercase";

interface SearchPaletteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Runs once the box has closed, to put the keyboard's focus back. */
  readonly onClosed: (event: Event) => void;
  readonly api: SearchApi;
  readonly actions: readonly Action[];
  /** Sends a question to the chat, or with "" only opens it. Left out where there is no chat. */
  readonly onAsk?: ((text: string) => void) | undefined;
  /** How far down the box opens, to sit over the top bar's search box. */
  readonly top: string;
}

export function SearchPalette({
  open,
  onOpenChange,
  onClosed,
  top,
  api,
  ...list
}: SearchPaletteProps): ReactNode {
  // Out here, since the dialog's content goes when the box closes, and what loaded stays.
  const search = useSearchData(api, open, list.onAsk !== undefined);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        onCloseAutoFocus={onClosed}
        style={{ top }}
        className="w-[600px] origin-top translate-y-0 gap-0 overflow-hidden rounded-2xl bg-popover p-0 shadow-pop data-[state=closed]:animate-palette-out data-[state=open]:animate-palette-in motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none sm:max-w-[600px]"
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <PaletteBody search={search} onOpenChange={onOpenChange} {...list} />
      </DialogContent>
    </Dialog>
  );
}

function openRow(row: Row): void {
  switch (row.kind) {
    case "app":
      navigate(pathOf({ page: "app", app: row.app.id }));
      break;
    case "hub":
      navigate(pathOf({ page: "hub", hub: row.hub.id }));
      break;
    case "metric":
      navigate(pathOf({ page: "metrics", metric: row.metric.name }));
      break;
    case "action":
      row.action.run([]);
      break;
  }
}

/** What the keys do, under the rows. Enter asks while the ask row is the one picked. */
function KeyHints({ asking }: { readonly asking: boolean }): ReactNode {
  return (
    <footer className="flex items-center gap-4 border-t px-4 py-2 text-xs text-fg-3">
      <span className="flex items-center gap-1.5">
        <Kbd>↑</Kbd>
        <Kbd>↓</Kbd> move
      </span>
      <span className="flex items-center gap-1.5">
        <Kbd>↵</Kbd> {asking ? "ask dipper" : "open"}
      </span>
      <span className="flex items-center gap-1.5">
        <Kbd>esc</Kbd> close
      </span>
    </footer>
  );
}

/** The ask row's key, which no app, metric, or action row has. */
const ASK = "ask";

/** The row Enter starts on: the best match for a query, or else the ask row when there is one. */
function firstOf(groups: readonly Group[], asking: boolean, query: string): string {
  const first = groups[0]?.rows[0];
  if (first !== undefined && (query !== "" || !asking)) {
    return rowKey(first);
  }
  return asking ? ASK : "";
}

/**
 * The row the arrow keys are on. It is the first row again whenever the first row changes, so
 * Enter opens the best match even when that match arrived after the typing.
 */
function useSelected(firstKey: string): [string, (key: string) => void] {
  const [moved, setMoved] = useState({ from: "", to: "" });
  return [
    moved.from === firstKey ? moved.to : firstKey,
    (to) => {
      setMoved({ from: firstKey, to });
    },
  ];
}

interface SearchBoxProps {
  readonly query: string;
  readonly onChange: (query: string) => void;
  readonly prompt: string;
}

function SearchBox({ query, onChange, prompt }: SearchBoxProps): ReactNode {
  return (
    <div className="relative">
      <CommandInput
        value={query}
        onValueChange={onChange}
        placeholder={prompt}
        className="text-[14px] placeholder:text-fg-3"
      />
      <span className="absolute top-1/2 right-4 flex -translate-y-1/2">
        <Kbd>esc</Kbd>
      </span>
    </div>
  );
}

/** The ask row in its own group, drawn above the matches whatever its place in the list. */
function Ask({
  question,
  onPick,
  selected,
}: {
  readonly selected: boolean;
  readonly question: string;
  readonly onPick: () => void;
}) {
  return (
    <CommandGroup className="order-first p-0">
      <AskRow selected={selected} value={ASK} question={question} onPick={onPick} />
    </CommandGroup>
  );
}

/** The matches, under their headings. */
function Groups({
  groups,
  onPick,
  selected,
}: {
  readonly selected: string;
  groups: readonly Group[];
  onPick: (row: Row) => void;
}) {
  return groups.map((group) => (
    <CommandGroup key={group.heading} heading={group.heading} className={HEADING}>
      {group.rows.map((row) => (
        <SearchRow
          selected={rowKey(row) === selected}
          key={rowKey(row)}
          row={row}
          onPick={onPick}
        />
      ))}
    </CommandGroup>
  ));
}

type ListProps = Omit<SearchPaletteProps, "open" | "onClosed" | "top" | "api"> & {
  readonly search: SearchLoad;
};

/** The questions an action asks before it runs, if any. */
function questionsOf(row: Row) {
  const inputs = row.kind === "action" ? row.action.inputs : undefined;
  return row.kind === "action" && inputs !== undefined && inputs.length > 0
    ? { action: row.action, inputs }
    : undefined;
}

/**
 * The search list, or once an action with questions is picked, its questions. It lives only while
 * the dialog is open, so each opening starts with the list.
 */
function PaletteBody(props: ListProps): ReactNode {
  const [asking, setAsking] = useState<ReturnType<typeof questionsOf>>();
  if (asking === undefined) {
    return <SearchList {...props} onQuestions={setAsking} />;
  }
  return (
    <ActionInputs
      action={asking.action}
      inputs={asking.inputs}
      onDone={(answers) => {
        props.onOpenChange(false);
        asking.action.run(answers);
      }}
    />
  );
}

/** Opens a picked row and closes the box, or asks the questions of an action that has them. */
function picker(
  onOpenChange: (open: boolean) => void,
  onQuestions: (questions: ReturnType<typeof questionsOf>) => void,
): (row: Row) => void {
  return (row) => {
    const questions = questionsOf(row);
    if (questions !== undefined) {
      onQuestions(questions);
      return;
    }
    onOpenChange(false);
    openRow(row);
  };
}

/**
 * What the list says when no row matches: cmdk's own empty state never shows beside the ask row,
 * which is always a row.
 */
function NoMatch({ ready, question }: { readonly ready: boolean; readonly question: string }) {
  return (
    <div role="presentation" className="py-6 text-center text-sm text-fg-3">
      {ready ? `Nothing matches “${question}”.` : "Looking…"}
    </div>
  );
}

/** The box and its rows. */
function SearchList({
  search,
  onOpenChange,
  actions,
  onAsk,
  onQuestions,
}: ListProps & {
  readonly onQuestions: (questions: ReturnType<typeof questionsOf>) => void;
}): ReactNode {
  const [query, setQuery] = useState("");
  const { data, ready, problems } = search;
  const pins = usePins();
  const groups = useMemo(() => {
    const all = onAsk === undefined ? actions : [...actions, ...skillActions(data.skills, onAsk)];
    return searchResults({ data, pins, actions: all, query });
  }, [data, pins, actions, onAsk, query]);
  const question = query.trim();
  const asking = onAsk !== undefined;
  const [selected, select] = useSelected(firstOf(groups, asking, question));
  const pick = picker(onOpenChange, onQuestions);
  const ask = (): void => {
    onOpenChange(false);
    onAsk?.(question);
  };
  return (
    <Command
      label="Search"
      shouldFilter={false}
      loop
      // Ctrl+K closes the box, so it can't also move up a row.
      vimBindings={false}
      value={selected}
      onValueChange={select}
      className="rounded-none **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:gap-2.5 **:data-[slot=command-input-wrapper]:px-4 **:data-[slot=command-input-wrapper]:pr-14"
    >
      <SearchBox
        query={query}
        onChange={setQuery}
        prompt={onAsk === undefined ? SEARCH_PROMPT : ASK_PROMPT}
      />
      <CommandList className="max-h-[420px] p-1.5 [&>[cmdk-list-sizer]]:flex [&>[cmdk-list-sizer]]:flex-col">
        {asking && question === "" ? (
          <Ask selected={selected === ASK} question={question} onPick={ask} />
        ) : null}
        {groups.length === 0 ? <NoMatch ready={ready} question={question} /> : null}
        <Groups selected={selected} groups={groups} onPick={pick} />
        {/* After the matches, so cmdk's own pick on each keystroke is the best match, yet drawn
            first, and one key up from the first match with loop. */}
        {asking && question !== "" ? (
          <Ask selected={selected === ASK} question={question} onPick={ask} />
        ) : null}
      </CommandList>
      {problems.map((problem) => (
        <p key={problem} role="alert" className="border-t px-4 py-2 text-xs text-fg-3">
          {problem}
        </p>
      ))}
      <KeyHints asking={asking && selected === ASK} />
    </Command>
  );
}
