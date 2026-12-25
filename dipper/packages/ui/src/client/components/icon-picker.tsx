import { ICONS, type Icon } from "@dipper/core/browser";
import { RadioGroup } from "radix-ui";
import { useState, type ReactNode } from "react";
import { SearchBox } from "./search-box.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { ICON } from "./look.tsx";

/** How an icon or a color looks as a button to pick it. */
export const PICK_BUTTON =
  "flex items-center justify-center rounded-control outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring";

/** An icon's or a color's name as a person reads it: "shopping-cart" is "Shopping cart". */
export const pickName = (name: string): string =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`.replaceAll("-", " ");

interface IconsProps {
  /** The picked icon. None is marked when it is left out or isn't one of the list. */
  readonly icon: string | undefined;
  readonly onPick: (icon: Icon) => void;
}

/** The icons to pick from, in a grid. The Metrics page's Edit wording dialog shows it too. */
export function Icons({ icon, onPick }: IconsProps): ReactNode {
  const [words, setWords] = useState("");
  const query = words.trim().toLowerCase().replaceAll(/\s+/g, "-");
  const matches = ICONS.filter((name) => name.includes(query));
  return (
    <div
      className="flex flex-col gap-2"
      onKeyDownCapture={(event) => {
        // Searching shouldn't submit the enclosing dialog.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
        }
      }}
    >
      <SearchBox label="Search icons" words={words} onWords={setWords} />
      <RadioGroup.Root
        aria-label="Icon"
        value={icon ?? ""}
        loop
        onValueChange={(value) => {
          const next = ICONS.find((name) => name === value);
          if (next !== undefined) {
            onPick(next);
          }
        }}
        className="grid h-56 content-start grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1 overflow-y-auto rounded-control border p-1.5"
      >
        {matches.length === 0 && (
          <p role="status" className="col-span-full py-4 text-center text-body text-fg-2">
            No icons found. Try another name.
          </p>
        )}
        {matches.map((name) => {
          const Shown = ICON[name];
          return (
            <RadioGroup.Item
              key={name}
              value={name}
              aria-label={pickName(name)}
              title={pickName(name)}
              className={cn(
                PICK_BUTTON,
                "h-9 text-fg-2 hover:bg-hover hover:text-foreground",
                name === icon && "bg-selected text-foreground",
              )}
            >
              <Shown aria-hidden="true" className="size-[18px]" />
            </RadioGroup.Item>
          );
        })}
      </RadioGroup.Root>
    </div>
  );
}
