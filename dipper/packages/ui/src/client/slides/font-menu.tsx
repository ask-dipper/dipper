// The fonts a text or a theme can have, each written in itself.
import { SLIDE_FONTS } from "@dipper/core/browser";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { BrandFontNames } from "./brand-fonts.ts";
import { ToolbarMenu } from "./toolbar-menu.tsx";

const ROW =
  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted";

/** Picks a font: the company's own, then those most computers have. Undefined is `unset`. */
export function FontMenu({
  value,
  label = "Font",
  unset = "Theme font",
  onPick,
}: {
  readonly value: string | undefined;
  readonly label?: string;
  readonly unset?: string;
  readonly onPick: (font: string | undefined) => void;
}): ReactNode {
  const company = useContext(BrandFontNames);
  // The one in use is there even when it isn't among them.
  const names = new Set([...company, ...SLIDE_FONTS, ...(value === undefined ? [] : [value])]);
  return (
    <ToolbarMenu
      label={label}
      className="max-h-80 w-56 overflow-y-auto p-1.5"
      button={
        <>
          <span className="max-w-28 truncate" style={{ fontFamily: value }}>
            {value ?? unset}
          </span>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </>
      }
    >
      {(close) =>
        [undefined, ...names].map((font) => (
          <button
            key={font ?? ""}
            type="button"
            aria-pressed={font === value}
            onClick={() => {
              onPick(font);
              close();
            }}
            style={{ fontFamily: font }}
            className={ROW}
          >
            {font ?? unset}
            {font === value ? <CheckIcon className="size-3.5" /> : null}
          </button>
        ))
      }
    </ToolbarMenu>
  );
}
