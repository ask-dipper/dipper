// The one button that adds a key for another tool. It asks what the key is for first, since a key
// saved for one thing can never do another (concept/settings.md#workspace).
import { CommandEmpty } from "cmdk";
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
import { ApiDialog, type Does, type SavedApi } from "./api-dialog.tsx";
import type { NewSource } from "./new-connection.tsx";

interface Use {
  readonly value: "loads" | Does;
  readonly label: string;
  readonly about: string;
}

const USES: readonly Use[] = [
  {
    value: "loads",
    label: "Loading data",
    about: "Keeps a tool’s tables in your warehouse up to date.",
  },
  {
    value: "reads",
    label: "Reading",
    about: "Lets functions look something up in a tool. Dipper refuses any change.",
  },
  {
    value: "changes",
    label: "Making changes",
    about: "Lets functions change something in a tool, such as pausing an ad.",
  },
];

interface AddKeyProps {
  /** The sources a key for loading can be added for. */
  readonly sources: readonly NewSource[];
  /** Whether this person can save a key for functions. */
  readonly functions: boolean;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly onSource: (source: NewSource) => void;
  /** The IDs that functions' keys have already. */
  readonly taken: readonly string[];
  /** Saves a key for functions. */
  readonly onSave: (saved: SavedApi) => Promise<void>;
}

export function AddKey(props: AddKeyProps): ReactNode {
  const { sources, functions, buttonRef, onSource, taken, onSave } = props;
  const [does, setDoes] = useState<Does>();
  if (sources.length === 0 && !functions) {
    return null;
  }
  return (
    <>
      <AddKeyButton {...{ sources, functions, buttonRef, onSource }} onApi={setDoes} />
      {does === undefined ? null : (
        <ApiDialog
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
  const { sources, functions, buttonRef, onSource, onApi } = props;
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
  const { sources, functions, onSource, onApi } = props;
  const [picking, setPicking] = useState(false);
  if (picking) {
    return <Sources sources={sources} onPick={onSource} />;
  }
  return (
    <Uses
      uses={USES.filter(({ value }) => (value === "loads" ? sources.length > 0 : functions))}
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
          <span className="text-caption text-pretty text-fg-3">{about}</span>
        </button>
      ))}
    </div>
  );
}

interface SourcesProps {
  readonly sources: readonly NewSource[];
  readonly onPick: (source: NewSource) => void;
}

/** The sources a key can be added for, to search and pick from. */
function Sources({ sources, onPick }: SourcesProps): ReactNode {
  return (
    <Command label="Sources">
      <CommandInput autoFocus placeholder="Search sources" className="text-body" />
      <CommandList className="p-1.5">
        <CommandEmpty className="px-3 py-5 text-center text-label text-pretty text-fg-3">
          No source by that name. Ask Dipper in chat to build a pipe for it.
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
    </Command>
  );
}
