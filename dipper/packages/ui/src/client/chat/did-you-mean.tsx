// The menus over the ask box. "Did you mean" (concept/chat.md#metric-names-while-typing) lists
// what a word that names several metrics may mean, each with its one-line definition, and choosing
// is optional. Typing @ lists what the person can name: the open app's components, and the apps,
// hubs, metrics, and pages they can open. Typing / at the start lists the skills the person can
// run, under /new where the box can start a new chat. A menu taller than its space scrolls, and
// follows the option the arrow keys are on.
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { AtOption } from "./at-menu.ts";
import { MentionIcon } from "./mention-icon.tsx";
import type { Meaning } from "./names.ts";
import { NEW_CHAT, runSkill, skillTitle, type SlashOption } from "./skills.ts";

interface Option<T> {
  readonly value: T;
  readonly key: string;
  readonly title: string;
  readonly description?: string | undefined;
  /** What to type for it, such as a skill's /name, beside the title. */
  readonly hint?: string | undefined;
  /** An icon before the title, as a mention's. */
  readonly icon?: ReactNode;
}

interface MenuListProps<T> {
  readonly label: string;
  readonly heading: string;
  readonly options: readonly Option<T>[];
  /** The one the arrow keys are on. -1 for none. */
  readonly active: number;
  readonly onPick: (value: T) => void;
}

/** Keeps the option the arrow keys are on in view, and the heading with the first one. */
function useActiveInView(active: number) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = list.current;
    if (menu === null || active < 0) {
      return;
    }
    if (active === 0) {
      menu.scrollTop = 0;
      return;
    }
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return list;
}

function MenuList<T>({ label, heading, options, active, onPick }: MenuListProps<T>): ReactNode {
  const list = useActiveInView(active);
  return (
    <div
      ref={list}
      role="listbox"
      aria-label={label}
      className="absolute bottom-full left-0 z-20 mb-2 flex max-h-72 w-full max-w-sm flex-col overflow-x-hidden overflow-y-auto rounded-card border bg-popover p-1 shadow-pop"
    >
      <p className="px-2.5 pt-1.5 pb-1 text-caption font-medium text-fg-3">{heading}</p>
      {options.map(({ key, title, description, hint, icon, value }, index) => (
        <button
          key={key}
          type="button"
          role="option"
          aria-selected={index === active}
          // The box keeps the caret, so the chip lands where the word was.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            onPick(value);
          }}
          className={cn(
            "flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left hover:bg-hover",
            index === active && "bg-hover",
          )}
        >
          {icon}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="min-w-0 text-label font-medium wrap-anywhere text-foreground">
                {title}
              </span>
              {hint === undefined ? null : (
                <span className="max-w-full font-mono text-caption wrap-anywhere text-fg-3">
                  {hint}
                </span>
              )}
            </span>
            {description === undefined ? null : (
              <span className="line-clamp-1 text-caption text-fg-2">{description}</span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

interface DidYouMeanProps {
  /** The words being chosen for, as typed. */
  readonly words: string;
  readonly candidates: readonly Meaning[];
  readonly active: number;
  readonly onPick: (meaning: Meaning) => void;
}

export function DidYouMean({ words, candidates, active, onPick }: DidYouMeanProps): ReactNode {
  return (
    <MenuList
      label={`Did you mean, for ${words}`}
      heading="Did you mean"
      options={candidates.map((value) => ({
        value,
        key: value.name,
        title: value.title,
        description: value.description,
      }))}
      active={active}
      onPick={onPick}
    />
  );
}

interface AtMenuProps {
  readonly options: readonly AtOption[];
  readonly active: number;
  readonly onPick: (option: AtOption) => void;
}

export function AtMenu({ options, active, onPick }: AtMenuProps): ReactNode {
  return (
    <MenuList
      label="Things to mention"
      heading="Mention"
      options={options.map((value) => ({
        value,
        key: `${value.kind}:${value.id}`,
        title: value.title,
        description: value.note,
        icon: <MentionIcon kind={value.kind} id={value.id} />,
      }))}
      active={active}
      onPick={onPick}
    />
  );
}

interface SlashMenuProps {
  readonly options: readonly SlashOption[];
  readonly active: number;
  readonly onPick: (option: SlashOption) => void;
}

const slashRow = (option: SlashOption): Option<SlashOption> =>
  option.kind === "new"
    ? {
        value: option,
        key: NEW_CHAT,
        title: "New chat",
        description: "Start a new chat.",
        hint: NEW_CHAT,
      }
    : {
        value: option,
        key: `skill ${option.skill.name}`,
        title: skillTitle(option.skill.name),
        description: option.skill.description,
        hint: runSkill(option.skill.name),
      };

export function SlashMenu({ options, active, onPick }: SlashMenuProps): ReactNode {
  const commands = options.some(({ kind }) => kind === "new");
  return (
    <MenuList
      label={commands ? "Commands and skills" : "Skills"}
      heading={commands ? "Commands and skills" : "Run a skill"}
      options={options.map(slashRow)}
      active={active}
      onPick={onPick}
    />
  );
}
