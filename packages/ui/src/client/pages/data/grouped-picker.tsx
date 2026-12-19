// The picker of a Data page layer beneath the cubes: the name in the heading, which opens
// everything to pick from in groups, such as the client's own models and then each source's
// cleaned tables, with a box to find one.
import { ChevronsUpDownIcon, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link } from "../../navigation/router.tsx";
import { readKept, writeKept } from "../../browser/stored.ts";
import { SearchBox } from "../../components/search-box.tsx";

/** One thing to pick. */
interface PickItem {
  readonly name: string;
  readonly href: string;
  /** Optional item icon; falls back to words.Icon when omitted. */
  readonly icon?: ReactNode;
  /** What shows at the row's end, such as how many columns it has. */
  readonly note?: string;
  /** Whether it has a draft nobody has published yet, which the row marks with an amber dot. */
  readonly draft?: boolean;
}

/** A group of items, with an optional heading when the picker has multiple sections. */
interface PickGroup {
  readonly label?: string;
  readonly items: readonly PickItem[];
}

/** The groups whose items have the words, in order. */
export type Groups = (words: string) => readonly PickGroup[];

/** What the layer calls its things. */
export interface PickerWords {
  /** The list's name, such as Models. */
  readonly list: string;
  /** The search box's name and placeholder, such as "Find a model". */
  readonly find: string;
  /** The heading button's title, such as "Choose another model". */
  readonly choose: string;
  readonly Icon?: LucideIcon;
}

interface ListProps {
  readonly groups: Groups;
  /** The href of the one on screen. */
  readonly current: string;
  readonly words: PickerWords;
  /** Optional content beneath the list, such as restricted item counts. */
  readonly footer?: ReactNode;
  readonly viewer?: string;
  readonly organize?: (() => void) | undefined;
}

function PickLink({
  item,
  current,
  Icon,
}: {
  readonly item: PickItem;
  readonly current: boolean;
  readonly Icon: LucideIcon | undefined;
}): ReactNode {
  return (
    <li>
      <Link
        href={item.href}
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[13.5px] transition-colors",
          current
            ? "bg-selected font-semibold text-foreground"
            : "text-fg-2 hover:bg-hover hover:text-foreground",
        )}
      >
        {item.icon ??
          (Icon === undefined ? null : (
            <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          ))}
        <span className="min-w-0 flex-1 truncate">{item.name}</span>
        {item.draft === true ? (
          <span
            role="img"
            aria-label="Draft"
            title="Draft"
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : null}
        {item.note === undefined ? null : (
          <span className="shrink-0 text-[12px] font-normal text-fg-3 tabular-nums">
            {item.note}
          </span>
        )}
      </Link>
    </li>
  );
}

function PickItems({
  items,
  current,
  Icon,
}: {
  readonly items: readonly PickItem[];
  readonly current: string;
  readonly Icon: LucideIcon | undefined;
}): ReactNode {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
        <PickLink key={item.href} item={item} current={item.href === current} Icon={Icon} />
      ))}
    </ul>
  );
}

const COLLAPSED = "dipper.collapsed-cube-sections";

function PickSection({
  label,
  viewer,
  searching,
  children,
}: {
  label: string;
  viewer: string | undefined;
  searching: boolean;
  children: ReactNode;
}): ReactNode {
  const key = JSON.stringify([viewer, label]);
  const stored = () => new Set(readKept(COLLAPSED)?.split("\n") ?? []);
  const [closed, setClosed] = useState(() => stored().has(key));
  const fixed = viewer === undefined || searching;
  const open = fixed || !closed;
  function toggle() {
    const keys = stored();
    if (closed) {
      keys.delete(key);
    } else {
      keys.add(key);
    }
    writeKept(COLLAPSED, [...keys].join("\n"));
    setClosed(!closed);
  }
  return (
    <section aria-label={label} className="flex flex-col gap-0.5">
      <h2 className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-fg-3">
        {fixed ? (
          label
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className="flex w-full items-center justify-between text-left hover:text-foreground"
          >
            <span className="truncate">{label}</span>
            <span aria-hidden="true">{open ? "−" : "+"}</span>
          </button>
        )}
      </h2>
      {open ? children : null}
    </section>
  );
}

function PickList({ groups, current, words, footer, viewer, organize }: ListProps): ReactNode {
  const [sought, setSought] = useState("");
  const shown = groups(sought);
  return (
    <nav aria-label={words.list} className="flex max-h-[min(60dvh,28rem)] flex-col gap-2 p-1">
      <div className="shrink-0">
        <SearchBox label={words.find} words={sought} onWords={setSought} />
      </div>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
        {shown.length === 0 ? (
          <p className="px-2 text-[13px] text-fg-2">Nothing matches “{sought.trim()}”.</p>
        ) : (
          shown.map(({ label, items }, index) =>
            label === undefined ? (
              <PickItems key={index} items={items} current={current} Icon={words.Icon} />
            ) : (
              <PickSection
                key={label}
                label={label}
                viewer={viewer}
                searching={sought.trim() !== ""}
              >
                <PickItems items={items} current={current} Icon={words.Icon} />
              </PickSection>
            ),
          )
        )}
        {footer}
      </div>
      {organize ? (
        <button
          type="button"
          className="shrink-0 border-t px-2.5 py-2 text-left text-[13px] font-medium text-fg-2 hover:text-foreground"
          onClick={organize}
        >
          Organize cubes…
        </button>
      ) : null}
    </nav>
  );
}

interface GroupedPickerProps extends ListProps {
  /** The name in the heading. */
  readonly title: string;
}

export function GroupedPicker({ title, ...list }: GroupedPickerProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <h1 className="-mx-2 min-w-0 text-[18px] font-semibold text-foreground">
        <PopoverTrigger
          title={list.words.choose}
          className="flex max-w-full items-center gap-1.5 rounded-control px-2 py-1 outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring data-[state=open]:bg-hover"
        >
          <span className="truncate">{title}</span>
          <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
        </PopoverTrigger>
      </h1>
      <PopoverContent align="start" className="w-[22rem] p-1">
        <PickList
          {...list}
          organize={
            list.organize &&
            (() => {
              setOpen(false);
              list.organize?.();
            })
          }
        />
      </PopoverContent>
    </Popover>
  );
}
