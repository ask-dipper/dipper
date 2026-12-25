// One row of the search list: an app, a hub, a metric with its one-line definition, or an action. The
// row the arrow keys are on shows the Enter key, and an action with a shortcut shows its keys.
// Above them, with the chat, the row that asks Dipper, with search's one bird.
import type { Look } from "@dipper/core/browser";
import type { ComponentProps, ReactNode } from "react";
import { CommandItem } from "../../../vendor/shadcn/command.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Selection } from "../../components/selection.tsx";
import { Bird } from "../../brand/bird.tsx";
import { MetricIcon } from "../../components/metric-icon.tsx";
import { iconOf, inkOf } from "../../components/look.tsx";
import { Kbd } from "../../navigation/kbd.tsx";
import { rowKey, type Row } from "./results.ts";

const ICON = "size-4 shrink-0 text-fg-3";

/** An app's or a hub's own icon in its own color (concept/apps.md#icon-and-color). */
function lookIcon(look: Look, hub = false): ReactNode {
  const Icon = iconOf(look, hub);
  return <Icon className={cn("size-4 shrink-0", inkOf(look))} />;
}

interface Parts {
  readonly icon: ReactNode;
  readonly title: string;
  readonly note?: string | undefined;
  readonly keys?: string | undefined;
}

function partsOf(row: Row): Parts {
  switch (row.kind) {
    case "app":
      return { icon: lookIcon(row.app), title: row.app.title, note: row.note };
    case "hub":
      return {
        icon: lookIcon(row.hub, true),
        title: row.hub.title,
        note: row.hub.description,
      };
    case "metric":
      return {
        icon: <MetricIcon name={row.metric.icon} className={ICON} />,
        title: row.metric.title,
        note: row.metric.description,
      };
    case "action": {
      const { icon: Icon, title, note, keys } = row.action;
      return { icon: <Icon className={ICON} />, title, note, keys };
    }
  }
}

interface RowShellProps extends ComponentProps<typeof CommandItem> {
  readonly selected: boolean;
  /** The background's class while the row is picked. */
  readonly tint: string;
}

/** What every row draws: its background and the Enter key while it is picked. */
function RowShell({ selected, tint, children, ...item }: RowShellProps): ReactNode {
  return (
    <CommandItem
      {...item}
      className="group relative isolate gap-3 rounded-control px-3 py-2 text-body data-[selected=true]:bg-transparent"
    >
      {selected ? (
        <Selection group="search-row" className={cn("inset-0 -z-10 rounded-control", tint)} />
      ) : null}
      {children}
      <span className="hidden group-data-[selected=true]:inline-flex">
        <Kbd>↵</Kbd>
      </span>
    </CommandItem>
  );
}

interface SearchRowProps {
  readonly selected: boolean;
  readonly row: Row;
  readonly onPick: (row: Row) => void;
}

export function SearchRow({ row, onPick, selected }: SearchRowProps): ReactNode {
  const { icon, title, note, keys } = partsOf(row);
  return (
    <RowShell
      selected={selected}
      tint="bg-hover"
      data-dipper-launch={
        row.kind === "action" &&
        row.action.id.startsWith("skill:") &&
        (row.action.inputs?.length ?? 0) === 0
          ? ""
          : undefined
      }
      value={rowKey(row)}
      onSelect={() => {
        onPick(row);
      }}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        {note === undefined ? null : (
          <span className="block truncate text-caption text-fg-3">{note}</span>
        )}
      </span>
      {keys === undefined ? null : <Kbd>{keys}</Kbd>}
    </RowShell>
  );
}

interface AskRowProps {
  readonly selected: boolean;
  readonly value: string;
  readonly question: string;
  readonly onPick: () => void;
}

/** "Ask Dipper: …" with what was typed, or before anything is, what it can be asked. */
export function AskRow({ value, question, onPick, selected }: AskRowProps): ReactNode {
  return (
    <RowShell
      selected={selected}
      tint="bg-brand-tint"
      data-dipper-next={question}
      value={value}
      onSelect={onPick}
    >
      <Bird size={22} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-semibold text-brand-strong">Ask Dipper:</span>{" "}
        {question === "" ? (
          <span className="text-fg-3">anything about your numbers</span>
        ) : (
          question
        )}
      </span>
    </RowShell>
  );
}
