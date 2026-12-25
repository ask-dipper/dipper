// Add is one list of what this visitor may put on Home, under a heading for each kind, with one
// search box over all of it. A drag can pick the spot. A click or Enter takes the next gap.
import { ArrowLeftIcon, ChevronRightIcon, PlusIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../../vendor/shadcn/command.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Bird } from "../../brand/bird.tsx";
import { Block, Shape } from "../../states/skeleton.tsx";
import { AddLink } from "./add-link.tsx";
import { isAddress, narrowed, useSections, type Entry, type Section } from "./additions.ts";
import { newId, useDesk } from "./desk.ts";
import { useDrag } from "./drag.ts";
import { usePanelFocus } from "./frames.ts";
import { AppIcon } from "./icons.tsx";
import type { AddSection } from "./surfaces.ts";

/** How many rows a section shows before the person asks for the rest. */
const FEW = 4;
/** Rows stop short of the heading that stays on top of them. */
const ROW =
  "scroll-mt-8 gap-3 rounded-control px-2 py-1.5 text-label data-[selected=true]:bg-hover data-[selected=true]:text-foreground";
/** A heading stays in view while its section scrolls. */
const GROUP =
  "overflow-visible p-0 [&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 [&_[cmdk-group-heading]]:bg-popover [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-fg-3";

function Preview({ item, Icon }: Entry): ReactNode {
  if (item !== undefined && "target" in item) {
    return <AppIcon item={item} className="size-9 ring-1 ring-border" />;
  }
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-sunken text-fg-2 group-data-[selected=true]:bg-card">
      {Icon ? <Icon className="size-[18px] text-fg-2" aria-hidden="true" /> : <Bird size={28} />}
    </span>
  );
}

function AddRow({
  entry,
  onLink,
}: {
  readonly entry: Entry;
  readonly onLink: () => void;
}): ReactNode {
  const { edit, close, narrow } = useDesk();
  const { begin } = useDrag();
  const { item, title, detail, id } = entry;
  const drags = item !== undefined && !narrow;
  const Mark = item === undefined ? ChevronRightIcon : PlusIcon;
  return (
    <CommandItem
      value={id}
      className={cn(ROW, "group", drags && "cursor-grab touch-pan-y")}
      onSelect={() => {
        if (item === undefined) {
          onLink();
          return;
        }
        edit({ op: "add", item: { ...item, id: newId() } });
        close();
      }}
      onPointerDown={(event) => {
        if (item !== undefined) {
          begin(event, { ...item, id: newId() }, "new");
        }
      }}
    >
      <span className="sr-only">Add </span>
      <span className={drags ? "touch-none" : undefined}>
        <Preview {...entry} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title} </span>
        <span className="block truncate text-caption text-fg-3">{detail}</span>
      </span>
      <Mark
        aria-hidden="true"
        className="size-4 text-fg-3 group-data-[selected=true]:text-foreground"
      />
    </CommandItem>
  );
}

function Waiting(): ReactNode {
  return (
    <Shape className="flex flex-col gap-3 px-2 py-1.5">
      {["w-32", "w-24"].map((width) => (
        <div key={width} className="flex items-center gap-3">
          <Block className="size-9" />
          <Block className={cn("h-4", width)} />
        </div>
      ))}
    </Shape>
  );
}

interface RowsProps {
  readonly section: Section;
  readonly all: boolean;
  readonly onAll: (all: boolean, next: string | undefined) => void;
  readonly onLink: () => void;
}
function Rows({ section: { name, load }, all, onAll, onLink }: RowsProps): ReactNode {
  if (load.state === "loading") {
    return <Waiting />;
  }
  if (load.state === "failed") {
    return (
      <CommandItem value={`retry:${name}`} className={ROW} onSelect={() => load.retry?.()}>
        <span className="min-w-0 flex-1 text-fg-2">{load.message}</span>
        <RotateCwIcon aria-hidden="true" />
        Retry
      </CommandItem>
    );
  }
  const entries = load.value;
  // One more row takes the space of the button that would show it.
  const folds = entries.length > FEW + 1;
  const kind = name.toLowerCase();
  return (
    <>
      {(folds && !all ? entries.slice(0, FEW) : entries).map((entry) => (
        <AddRow key={entry.id} entry={entry} onLink={onLink} />
      ))}
      {folds ? (
        <CommandItem
          value={`more:${name}`}
          className={cn(ROW, "py-2 pl-14 font-medium text-fg-2")}
          onSelect={() => {
            onAll(!all, entries[all ? 0 : FEW]?.id);
          }}
        >
          {all ? `Show fewer ${kind}` : `Show ${String(entries.length - FEW)} more ${kind}`}
        </CommandItem>
      ) : null}
    </>
  );
}

function NoMatch({
  looking,
  query,
}: {
  readonly looking: boolean;
  readonly query: string;
}): ReactNode {
  return (
    <p role="presentation" className="px-2 py-6 text-center text-label text-fg-2">
      {looking ? "Looking…" : `Nothing matches “${query}”.`}
    </p>
  );
}

interface GalleryProps {
  /** The section to open with, on top and unfolded. */
  readonly first: AddSection | undefined;
}
function Everything({
  first,
  onLink,
}: GalleryProps & { readonly onLink: (address: string) => void }): ReactNode {
  const { narrow } = useDesk();
  const ref = usePanelFocus<HTMLInputElement>();
  const [query, search] = useState("");
  const [selected, select] = useState("");
  const [unfolded, unfold] = useState<readonly AddSection[]>(first ? [first] : []);
  const sections = useSections(first);
  const shown = narrowed(sections, query);
  const looking = sections.some(({ load }) => load.state === "loading");
  return (
    <Command
      label="Add to Home"
      shouldFilter={false}
      vimBindings={false}
      loop
      value={selected}
      onValueChange={select}
      className="min-h-0 flex-1 rounded-none **:data-[slot=command-input-wrapper]:mx-4 **:data-[slot=command-input-wrapper]:mb-3 **:data-[slot=command-input-wrapper]:shrink-0 **:data-[slot=command-input-wrapper]:rounded-control **:data-[slot=command-input-wrapper]:border **:data-[slot=command-input-wrapper]:bg-card focus-within:**:data-[slot=command-input-wrapper]:border-line-strong"
    >
      <CommandInput
        ref={ref}
        value={query}
        placeholder="Search widgets, apps, metrics…"
        className="text-label placeholder:text-fg-3"
        onValueChange={(words) => {
          search(words);
          unfold([]);
        }}
      />
      <CommandList className="max-h-none min-h-0 flex-1 border-t px-2 pb-2">
        {shown.map((section) => (
          <CommandGroup key={section.name} heading={section.name} className={GROUP}>
            <Rows
              section={section}
              all={unfolded.includes(section.name)}
              onAll={(all, next) => {
                const others = unfolded.filter((name) => name !== section.name);
                unfold(all ? [...others, section.name] : others);
                select(next ?? "");
              }}
              onLink={() => {
                onLink(isAddress(query) ? query.trim() : "");
              }}
            />
          </CommandGroup>
        ))}
        {shown.length === 0 ? <NoMatch looking={looking} query={query.trim()} /> : null}
      </CommandList>
      {narrow ? null : (
        <p className="border-t px-4 py-2.5 text-caption text-fg-3">
          Click to add, or drag to choose a spot.
        </p>
      )}
    </Command>
  );
}

export function Gallery({ first }: GalleryProps): ReactNode {
  const { close } = useDesk();
  /** The address the link form starts with, while it shows. */
  const [address, link] = useState<string>();
  return (
    <section
      data-home-panel=""
      role="dialog"
      aria-label="Add to Home"
      className="desk-open absolute bottom-2 left-[max(0.5rem,calc(50%-744px))] z-20 flex h-[min(580px,calc(100%-1rem))] w-[min(360px,calc(100%-1rem))] flex-col overflow-hidden rounded-card border bg-popover text-popover-foreground shadow-pop"
    >
      <div className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-3">
        {address === undefined ? null : (
          <Button
            variant="ghost"
            size="icon-xs"
            className="-ml-1"
            aria-label="Back to all"
            onClick={() => {
              link(undefined);
            }}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <h2 className="grow font-semibold">
          {address === undefined ? "Add to Home" : "Add a link"}
        </h2>
        <Button variant="ghost" size="icon-xs" aria-label="Close Add" onClick={close}>
          <XIcon />
        </Button>
      </div>
      {address === undefined ? (
        <Everything first={first} onLink={link} />
      ) : (
        <AddLink address={address} />
      )}
    </section>
  );
}
