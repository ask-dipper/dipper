// The page's own part of the top bar (concept/interface.md, "Top bar"): the hub's name as a plain
// title, and a "⋯" menu. An app's page names the app in its own heading instead (app-heading.tsx).
// The top bar holds an empty slot, and the page on screen fills it by rendering <TopBarTitle>:
//
//   <TopBarTitle title={hub.title} menu={<DropdownMenuItem>Copy link</DropdownMenuItem>} />
//
// Outside the shell, such as a view in a chat, it draws nothing.
import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreMenu } from "../components/more-menu.tsx";

const SlotContext = createContext<HTMLElement | null>(null);

/** Hands pages the top bar's slot. The shell renders this once. */
export const TopBarSlotProvider = SlotContext.Provider;

interface TopBarTitleProps {
  readonly title: string;
  /** The "⋯" menu's items, from vendor/shadcn/dropdown-menu.tsx. Without them there is no button. */
  readonly menu?: ReactNode;
}

export function TopBarTitle({ title, menu }: TopBarTitleProps): ReactNode {
  const slot = useContext(SlotContext);
  if (slot === null) {
    return null;
  }
  return createPortal(
    <>
      <span className="truncate px-1 text-base font-semibold tracking-tight">{title}</span>
      {menu === undefined ? null : <TitleMenu title={title} menu={menu} />}
    </>,
    slot,
  );
}

interface TitleMenuProps {
  readonly title: string;
  /** The menu's items, from vendor/shadcn/dropdown-menu.tsx. */
  readonly menu: ReactNode;
}

/** The "⋯" button after a page's title, and the menu it drops. */
export function TitleMenu({ title, menu }: TitleMenuProps): ReactNode {
  return (
    <MoreMenu label={`Settings for ${title}`} align="start">
      {menu}
    </MoreMenu>
  );
}
