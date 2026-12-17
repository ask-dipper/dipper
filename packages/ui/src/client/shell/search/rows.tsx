// One row of the search list: an app, a hub, a metric with its one-line definition, or an action. The
// row the arrow keys are on shows the Enter key, and an action with a shortcut shows its keys.
// Above them, with the chat, the row that asks Dipper, with search's one bird.
import type { Look } from "@dipper/core/browser";
import type { ReactNode } from "react";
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

interface SearchRowProps {
  readonly selected: boolean;
  readonly row: Row;
  readonly onPick: (row: Row) => void;
}

export function SearchRow({ row, onPick, selected }: SearchRowProps): ReactNode {
  const { icon, title, note, keys } = partsOf(row);
  return (
    <CommandItem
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
      className="group relative isolate gap-3 rounded-lg px-3 py-2 text-[13.5px] data-[selected=true]:bg-transparent"
    >
      {selected ? (
        <Selection group="search-row" className="inset-0 -z-10 rounded-lg bg-hover" />
      ) : null}
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        {note === undefined ? null : (
          <span className="block truncate text-xs text-fg-3">{note}</span>
        )}
      </span>
      {keys === undefined ? null : <Kbd>{keys}</Kbd>}
      <span className="hidden group-data-[selected=true]:inline-flex">
        <Kbd>↵</Kbd>
      </span>
    </CommandItem>
  );
}

interface AskRowProps {
  readonly selected: boolean;
  readonly value: string;
  readonly question: string;
  readonly onPick: () => void;
}

/** "Ask dipper: …" with what was typed, or before anything is, what it can be asked. */
export function AskRow({ value, question, onPick, selected }: AskRowProps): ReactNode {
  return (
    <CommandItem
      data-dipper-next={question}
      value={value}
      onSelect={onPick}
      className="group relative isolate gap-3 rounded-lg px-3 py-2 text-[13.5px] data-[selected=true]:bg-transparent"
    >
      {selected ? (
        <Selection group="search-row" className="inset-0 -z-10 rounded-lg bg-brand-tint" />
      ) : null}
      <Bird size={22} />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-semibold text-brand-strong">Ask dipper:</span>{" "}
        {question === "" ? (
          <span className="text-fg-3">anything about your numbers</span>
        ) : (
          question
        )}
      </span>
      <span className="hidden group-data-[selected=true]:inline-flex">
        <Kbd>↵</Kbd>
      </span>
    </CommandItem>
  );
}
