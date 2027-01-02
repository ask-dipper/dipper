// The fonts a text or a theme can have, each written in itself.
import { primaryFontFamily, SLIDE_FONTS } from "@dipper/core/browser";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { cssFontFamily } from "./use-slide-fonts.ts";
import { BrandFontNames } from "./brand-fonts.ts";
import { ToolbarMenu } from "./toolbar-menu.tsx";

const ROW =
  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-label text-foreground hover:bg-muted";

/** Google fonts to start from. Any other can be named. */
const WEB_FONTS = ["Inter", "DM Sans", "Playfair Display", "Space Grotesk", "JetBrains Mono"];

function GoogleFont({ onPick }: { readonly onPick: (font: string) => void }): ReactNode {
  const [name, setName] = useState("");
  return (
    <form
      className="flex gap-1 border-t border-border p-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() !== "") {
          onPick(name.trim());
        }
      }}
    >
      <input
        aria-label="Google font name"
        placeholder="Google font, such as Fraunces"
        maxLength={80}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-caption text-foreground"
      />
      <button
        type="submit"
        disabled={name.trim() === ""}
        className="rounded-md border border-border bg-muted px-2 py-1 text-caption text-foreground disabled:opacity-40"
      >
        Use
      </button>
    </form>
  );
}

function FontChoice({
  font,
  unset,
  chosen,
  onPick,
}: {
  readonly font: string | undefined;
  readonly unset: string;
  readonly chosen: boolean;
  readonly onPick: (font: string | undefined) => void;
}): ReactNode {
  const family = font === undefined ? undefined : primaryFontFamily(font);
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={() => {
        onPick(font);
      }}
      style={{ fontFamily: font === undefined ? undefined : cssFontFamily(font) }}
      className={ROW}
    >
      {family ?? unset}
      {chosen ? <CheckIcon className="size-3.5" /> : null}
    </button>
  );
}

/** Picks a font: the company's own, then those most computers have, then the web's. Undefined is `unset`. */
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
  const names = new Set([
    ...company,
    ...SLIDE_FONTS,
    ...WEB_FONTS,
    ...(value === undefined ? [] : [value]),
  ]);
  const shown = value === undefined ? undefined : primaryFontFamily(value);
  return (
    <ToolbarMenu
      label={label}
      className="max-h-80 w-56 overflow-y-auto p-1.5"
      button={
        <>
          <span
            className="max-w-28 truncate"
            style={{ fontFamily: value === undefined ? undefined : cssFontFamily(value) }}
          >
            {shown ?? unset}
          </span>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </>
      }
    >
      {(close) => {
        const pick = (font: string | undefined): void => {
          onPick(font);
          close();
        };
        return (
          <>
            {[undefined, ...names].map((font) => (
              <FontChoice
                key={font ?? ""}
                font={font}
                unset={unset}
                chosen={font === value}
                onPick={pick}
              />
            ))}
            <GoogleFont onPick={pick} />
          </>
        );
      }}
    </ToolbarMenu>
  );
}
