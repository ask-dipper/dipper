// Adding a key for a source that has none yet: pick the source, name the connection when the source
// has named ones, then fill in its fields.
import type { SourceKeyList } from "@dipper/core/browser";
import { PlusIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../../../vendor/shadcn/command.tsx";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../vendor/shadcn/popover.tsx";
import { onEscape } from "../../../components/key-entry.tsx";
import { SourceIcon } from "../../../components/source-icon.tsx";
import { ConnectionKeyForm } from "./connection-form.tsx";
import type { PartProps } from "./page-state.ts";

export type NewSource = SourceKeyList["others"][number];

interface AddConnectionProps {
  readonly others: readonly NewSource[];
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onPick: (source: NewSource) => void;
}

/** The sources a key can be added for, to search and pick from. */
export function AddConnection({ others, buttonRef, onPick }: AddConnectionProps): ReactNode {
  const [open, setOpen] = useState(false);
  // The form that opens takes the focus, so the closing list mustn't take it back.
  const leaving = useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={buttonRef} size="sm" variant="ghost" className="-my-1 text-[13px] text-fg-2">
          <PlusIcon />
          Add a key
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        aria-label="Add a key"
        className="w-72 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          if (leaving.current) {
            event.preventDefault();
            leaving.current = false;
          }
        }}
      >
        <Command label="Sources">
          <CommandInput placeholder="Search sources" className="text-[13.5px]" />
          <CommandList className="p-1.5">
            <CommandEmpty className="px-3 py-5 text-center text-[13px] text-pretty text-fg-3">
              No source by that name. Ask Dipper in chat to build a pipe for it.
            </CommandEmpty>
            {others.map((each) => (
              <CommandItem
                key={each.source}
                value={`${each.label} ${each.source}`}
                className="gap-2.5 rounded-lg px-2 py-1.5 text-[13.5px]"
                onSelect={() => {
                  leaving.current = true;
                  setOpen(false);
                  onPick(each);
                }}
              >
                <SourceIcon kind="library" name={each.source} />
                {each.label}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

interface NewConnectionProps extends PartProps {
  readonly adding: NewSource;
  readonly refresh: () => Promise<unknown>;
  readonly onClose: () => void;
}

/** The new connection, over the list, until its key is saved. */
export function NewConnection(props: NewConnectionProps): ReactNode {
  const { api, adding, refresh, toast, onClose } = props;
  const [connection, setConnection] = useState<string>();
  const ready = !adding.connections || connection !== undefined;
  return (
    <div className="flex flex-col gap-3 border-b px-5 py-4">
      <div className="flex items-center gap-4">
        <SourceIcon kind="library" name={adding.source} />
        <span className="text-[13.5px] font-medium">
          {adding.label}
          {connection === undefined ? null : (
            <span className="font-normal text-fg-3"> · {connection}</span>
          )}
        </span>
      </div>
      {ready ? (
        <ConnectionKeyForm
          api={api}
          source={adding.source}
          connection={connection}
          onSaved={async () => {
            await refresh();
            onClose();
            toast(`${adding.label} key saved. Ask Dipper in chat to turn it on.`, {
              success: true,
              ms: 8000,
            });
          }}
          onCancel={onClose}
        />
      ) : (
        <NameConnection label={adding.label} onName={setConnection} onCancel={onClose} />
      )}
    </div>
  );
}

const CONNECTION = /^[a-z][a-z0-9_]*$/u;

interface NameConnectionProps {
  readonly label: string;
  readonly onName: (name: string) => void;
  readonly onCancel: () => void;
}

function NameConnection({ label, onName, onCancel }: NameConnectionProps): ReactNode {
  const id = useId();
  const [typed, setTyped] = useState("");
  const name = typed
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/gu, "_");
  const right = CONNECTION.test(name);
  return (
    <form
      className="flex max-w-xl flex-col gap-3"
      onKeyDown={onEscape(onCancel)}
      onSubmit={(event) => {
        event.preventDefault();
        if (right) {
          onName(name);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-[13px] font-medium">
          Name this connection
        </label>
        <Input
          id={id}
          className="h-9"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="vendor"
          aria-describedby={`${id}-hint`}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <p id={`${id}-hint`} className="text-[12.5px] text-pretty text-fg-3">
          {right
            ? `Its tables load into raw_${name}.`
            : typed.trim() === ""
              ? `You can connect ${label} more than once. A short name tells them apart.`
              : "Start with a letter, and use only letters, digits, and underscores."}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!right}>
          Continue
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
