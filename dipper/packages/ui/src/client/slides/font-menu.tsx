// The fonts a text or a theme can have, each written in itself.
import { SLIDE_FONTS } from "@dipper/core/browser";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { ElementPatch } from "./deck-ops.ts";
import { ToolbarMenu } from "./toolbar-menu.tsx";

/** The fonts to choose from, with the one in use even when it isn't among them. */
export const fontChoices = (value: string | undefined): readonly string[] =>
  value === undefined || SLIDE_FONTS.includes(value) ? SLIDE_FONTS : [value, ...SLIDE_FONTS];

const ROW =
  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted";

/** Picks a text's font. Undefined is the theme's. */
export function FontMenu({
  value,
  onUpdate,
}: {
  readonly value: string | undefined;
  readonly onUpdate: (patch: ElementPatch) => void;
}): ReactNode {
  return (
    <ToolbarMenu
      label="Font"
      className="max-h-80 w-56 overflow-y-auto p-1.5"
      button={
        <>
          <span className="max-w-28 truncate" style={{ fontFamily: value }}>
            {value ?? "Theme font"}
          </span>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </>
      }
    >
      {(close) =>
        [undefined, ...fontChoices(value)].map((font) => (
          <button
            key={font ?? ""}
            type="button"
            aria-pressed={font === value}
            onClick={() => {
              onUpdate(font === undefined ? { font } : { font });
              close();
            }}
            style={{ fontFamily: font }}
            className={ROW}
          >
            {font ?? "Theme font"}
            {font === value ? <CheckIcon className="size-3.5" /> : null}
          </button>
        ))
      }
    </ToolbarMenu>
  );
}
