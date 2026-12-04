import { ICONS, type Icon } from "@dipper/core/browser";
import { RadioGroup } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { ICON } from "./look.tsx";

const PICK =
  "flex items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring";

/** An icon's or a color's name as a person reads it: "shopping-cart" is "Shopping cart". */
const nameOf = (name: string): string =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`.replaceAll("-", " ");

interface IconsProps {
  /** The picked icon. None is marked when it is left out or isn't one of the list. */
  readonly icon: string | undefined;
  readonly onPick: (icon: Icon) => void;
}

/** The icons to pick from, in a grid. The Metrics page's Edit wording dialog shows it too. */
export function Icons({ icon, onPick }: IconsProps): ReactNode {
  return (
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
      className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1 overflow-y-auto rounded-control border p-1.5"
    >
      {ICONS.map((name) => {
        const Shown = ICON[name];
        return (
          <RadioGroup.Item
            key={name}
            value={name}
            aria-label={nameOf(name)}
            title={nameOf(name)}
            className={cn(
              PICK,
              "h-9 text-fg-2 hover:bg-hover hover:text-foreground",
              name === icon && "bg-selected text-foreground",
            )}
          >
            <Shown aria-hidden="true" className="size-[18px]" />
          </RadioGroup.Item>
        );
      })}
    </RadioGroup.Root>
  );
}
