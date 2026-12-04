// A card's title while the layout is edited (concept/apps.md#hand-edits): a text box as wide as
// its text, so the rest of the title bar still drags the card. Clearing a chart's title brings
// back the one its measure names give it.
import { placedComponents } from "@dipper/core/browser";
import type { ReactNode } from "react";
import type { SendOp } from "../../layout/edit/context.ts";
import { usePage } from "../../page.ts";
import { OwnTitle } from "./title-box.tsx";

/**
 * The frame's title type, with a dashed outline that says it can be changed. The outline shows on
 * the card under the pointer or holding focus, or always on a screen with no hover.
 */
const BOX =
  "field-sizing-content max-w-full min-w-24 cursor-text rounded-sm bg-transparent px-1 -mx-1 text-sm font-medium text-fg-2 outline-1 outline-transparent outline-dashed group-hover:outline-line-strong group-focus-within:outline-line-strong [@media(hover:none)]:outline-line-strong placeholder:text-fg-2/70 hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-solid";

interface CardTitleProps {
  readonly id: string;
  /** The title the card shows, its own or the one it takes from its measures. */
  readonly shown: string | undefined;
  readonly edit: SendOp;
}

export function CardTitle({ id, shown, edit }: CardTitleProps): ReactNode {
  const { app } = usePage();
  const own = placedComponents(app).find(({ component }) => component.id === id)?.component.title;
  return (
    <OwnTitle id={id} title={own} without={shown ?? "Add a title"} className={BOX} edit={edit} />
  );
}
