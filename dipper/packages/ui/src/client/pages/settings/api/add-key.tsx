// The one button that adds a key for another tool. It asks what the key is for first, since a key
// saved for one thing can never do another (concept/settings.md#workspace).
import { CommandEmpty, useCommandState } from "cmdk";
import { PlusIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../../../vendor/shadcn/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../vendor/shadcn/popover.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { ConnectionDialog, type Does, type SavedConnection } from "./connection-dialog.tsx";
import type { NewSource } from "./new-source-key.tsx";
import { useWording } from "../../../wording/level.tsx";
import { SETTINGS } from "../../../wording/settings.ts";

interface Use {
  readonly value: "loads" | Does;
  readonly label: string;
  readonly about: "loadsAbout" | "readsAbout" | "changesAbout";
}

const USES: readonly Use[] = [
  {
    value: "loads",
    label: "Loading data",
    about: "loadsAbout",
  },
  {
    value: "reads",
    label: "Reading",
    about: "readsAbout",
  },
  {
    value: "changes",
    label: "Making changes",
    about: "changesAbout",
  },
];

export interface AddKeyProps {
  /** The library's sources a key for loading can be added for. */
  readonly sources: readonly NewSource[];
  /** Asks the chat for a connector the library lacks. Left out for someone who can't build one. */
  readonly onBuild: ((tool: string) => void) | undefined;
  /** Whether this person can save a key for functions. */
  readonly functions: boolean;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onSource: (source: NewSource) => void;
  /** The IDs that functions' keys have already. */
  readonly taken: readonly string[];
  /** Saves a key for functions. */
  readonly onSave: (saved: SavedConnection) => Promise<void>;
}

export function AddKey(props: AddKeyProps): ReactNode {
  const { sources, onBuild, functions, buttonRef, onSource, taken, onSave } = props;
  const [does, setDoes] = useState<Does>();
  if (sources.length === 0 && onBuild === undefined && !functions) {
    return null;
  }
  return (
    <>
      <AddKeyButton {...{ sources, onBuild, functions, buttonRef, onSource }} onApi={setDoes} />
      {does === undefined ? null : (
        <ConnectionDialog
          saved={undefined}
          does={does}
          taken={taken}
          returnFocusTo={buttonRef}
          onSave={onSave}
          onClose={() => {
            setDoes(undefined);
          }}
        />
      )}
    </>
  );
}

interface AddKeyButtonProps extends Omit<AddKeyProps, "taken" | "onSave"> {
  readonly onApi: (does: Does) => void;
}

function AddKeyButton(props: AddKeyButtonProps): ReactNode {
  const { sources, onBuild, functions, buttonRef, onSource, onApi } = props;
  const [open, setOpen] = useState(false);
  // The form that opens takes the focus, so the closing list mustn't take it back.
  const leaving = useRef(false);
  const leave = (): void => {
    leaving.current = true;
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={buttonRef} size="sm" variant="ghost" className="-my-1 text-label text-fg-2">
          <PlusIcon />
          Add key
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        aria-label="Add key"
        className="w-80 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          if (leaving.current) {
            event.preventDefault();
            leaving.current = false;
          }
        }}
      >
        <Choices
          {...{ sources, functions }}
          onSource={(source) => {
            leave();
            onSource(source);
          }}
          onBuild={
            onBuild &&
            ((tool) => {
              leave();
              onBuild(tool);
            })
          }
          onApi={(does) => {
            leave();
            onApi(does);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** What the key is for, and for one that loads data, which source. */
function Choices(props: Omit<AddKeyButtonProps, "buttonRef">): ReactNode {
  const { sources, onBuild, functions, onSource, onApi } = props;
  const [picking, setPicking] = useState(false);
  if (picking) {
    return <Sources {...{ sources, onBuild }} onPick={onSource} />;
  }
  const loads = sources.length > 0 || onBuild !== undefined;
  return (
    <Uses
      uses={USES.filter(({ value }) => (value === "loads" ? loads : functions))}
      onPick={(use) => {
        if (use === "loads") {
          setPicking(true);
        } else {
          onApi(use);
        }
      }}
    />
  );
}

interface UsesProps {
  readonly uses: readonly Use[];
  readonly onPick: (use: Use["value"]) => void;
}

function Uses({ uses, onPick }: UsesProps): ReactNode {
  const say = useWording(SETTINGS);
  return (
    <div role="group" aria-label="What is the key for?" className="flex flex-col p-1.5">
      <p aria-hidden="true" className="px-2.5 pt-1.5 pb-1 text-label font-medium text-fg-2">
        What is the key for?
      </p>
      {uses.map(({ value, label, about }) => (
        <button
          key={value}
          type="button"
          className="flex flex-col gap-0.5 rounded-control px-2.5 py-2 text-left transition-colors hover:bg-hover"
          onClick={() => {
            onPick(value);
          }}
        >
          <span className="text-body font-medium text-foreground">{label}</span>
          <span className="text-caption text-pretty text-fg-3">{say(about)}</span>
        </button>
      ))}
    </div>
  );
}

interface SourcesProps extends Pick<AddKeyProps, "sources" | "onBuild"> {
  readonly onPick: (source: NewSource) => void;
}

/** The library's connectors to search and pick from, and a way to have one built. */
function Sources({ sources, onBuild, onPick }: SourcesProps): ReactNode {
  const [typed, setTyped] = useState("");
  return (
    <Command label="Connectors">
      <CommandInput
        autoFocus
        placeholder="Search connectors"
        className="text-body"
        value={typed}
        onValueChange={setTyped}
      />
      <div className="px-3.5 pt-3 pb-1">
        <p className="text-label font-medium text-fg-2">Ready-made connectors</p>
        <p className="text-caption text-pretty text-fg-3">
          Kept up to date by Dipper. Just add your key.
        </p>
      </div>
      <CommandList className="p-1.5">
        <CommandEmpty className="px-3 py-5 text-center text-label text-pretty text-fg-3">
          {sources.length === 0
            ? "Every ready-made connector has a key already."
            : "No ready-made connector by that name."}
          {onBuild === undefined ? " A developer can build one in chat." : null}
        </CommandEmpty>
        {sources.map((each) => (
          <CommandItem
            key={each.source}
            value={`${each.label} ${each.source}`}
            className="gap-2.5 rounded-control px-2 py-1.5 text-body"
            onSelect={() => {
              onPick(each);
            }}
          >
            <SourceIcon kind="library" name={each.source} />
            {each.label}
          </CommandItem>
        ))}
      </CommandList>
      {onBuild === undefined ? null : <BuildOne typed={typed.trim()} onBuild={onBuild} />}
    </Command>
  );
}

interface BuildOneProps {
  readonly typed: string;
  readonly onBuild: (tool: string) => void;
}

/** Has a connector built in chat, for the tool searched for when no ready-made one matches. */
function BuildOne({ typed, onBuild }: BuildOneProps): ReactNode {
  const tool = useCommandState(({ filtered }) => filtered.count) === 0 ? typed : "";
  return (
    <div className="border-t p-1.5">
      <button
        type="button"
        className="flex w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-hover"
        onKeyDown={(event) => {
          // The list would take Enter for the connector it has marked.
          if (event.key === "Enter") {
            event.stopPropagation();
          }
        }}
        onClick={() => {
          onBuild(tool);
        }}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2">
          <PlusIcon aria-hidden="true" className="size-4" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body font-medium text-foreground">
            {tool === "" ? "Add a custom connector" : `Build one for ${tool}`}
          </span>
          <span className="text-caption text-fg-3">Dipper builds it with you in chat.</span>
        </span>
      </button>
    </div>
  );
}
