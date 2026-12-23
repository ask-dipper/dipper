// A component's title as a text box while the layout is edited (concept/apps.md#hand-edits), as a
// section's heading and a card's title both are. A new title goes to the draft like any gesture.
import { LONGEST_TITLE } from "@dipper/core/browser";
import type { ComponentProps, ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { useTyped } from "./typed.ts";

/** A text box in the Edit menu. */
export const MENU_BOX =
  "h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none placeholder:text-fg-2/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring";

/** The title as the app file takes it: on one line, with no space at either end. */
const tidy = (typed: string): string => typed.replace(/[\n\r]+/g, " ").trim();

interface TitleBoxProps {
  /** The component's own title, which a chart can leave out. */
  readonly title: string | undefined;
  /**
   * Whether clearing the box removes the title, as a card's can be, so it shows the one its
   * measures give it. A section's can't: an empty box puts the old one back.
   */
  readonly clearable?: boolean;
  /** What an empty box shows. */
  readonly placeholder?: string | undefined;
  readonly label: string;
  readonly className: string;
  /** Saves a new title, or null to remove it. */
  readonly onRename: (title: string | null) => Promise<void>;
}

/** The title to save from what was typed, or undefined when nothing changes. */
function nextTitle(
  typed: string,
  title: string | undefined,
  clearable: boolean,
): string | null | undefined {
  const next = tidy(typed);
  if (next === "") {
    return clearable && title !== undefined ? null : undefined;
  }
  return next === title ? undefined : next;
}

interface TypedInputProps extends Omit<
  ComponentProps<"input">,
  "value" | "onChange" | "onBlur" | "onKeyDown"
> {
  /** The saved text, which shows until someone types over it. */
  readonly value: string;
  /** Saves what was typed, or returns undefined when there is nothing to save. */
  readonly keep: (typed: string) => Promise<void> | undefined;
}

/** Enter or leaving the box keeps what was typed. Escape puts the old text back. */
export function TypedInput({ value, keep, ...input }: TypedInputProps): ReactNode {
  const { typed, type, putBack, leave } = useTyped();
  return (
    <input
      data-no-drag
      {...input}
      value={typed ?? value}
      onChange={(event) => {
        type(event.target.value);
      }}
      onBlur={() => {
        leave(keep);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          putBack();
        }
      }}
    />
  );
}

export function TitleBox(props: TitleBoxProps): ReactNode {
  const { title, clearable = false, placeholder, label, className, onRename } = props;
  return (
    <TypedInput
      aria-label={label}
      className={className}
      value={title ?? ""}
      placeholder={placeholder}
      maxLength={LONGEST_TITLE}
      keep={(text): Promise<void> | undefined => {
        const next = nextTitle(text, title, clearable);
        return next === undefined ? undefined : onRename(next);
      }}
    />
  );
}

interface OwnTitleProps {
  readonly id: string;
  /** The component's own title, which a chart can leave out. */
  readonly title: string | undefined;
  /** What the box shows of a component with no title of its own. */
  readonly without: string;
  readonly className: string;
  readonly edit: SendOp;
}

/** A card's own title. Clearing it brings back the one its measure names give it. */
export function OwnTitle({ id, title, without, className, edit }: OwnTitleProps): ReactNode {
  return (
    <TitleBox
      title={title}
      clearable
      // With a title of its own, the one the card would show without it isn't known here.
      placeholder={title === undefined ? without : "Its automatic title"}
      label="Title"
      className={className}
      onRename={async (next) => edit(update(id, { title: next }))}
    />
  );
}
