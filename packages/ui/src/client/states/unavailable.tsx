// The page for a link to an app or hub the person can't open (concept/interface.md#shared-states).
// A missing one and a hidden one look the same on purpose, so the page never shows a title or
// says which it is.
import type { ReactNode } from "react";
import { NotHerePage } from "./not-here.tsx";

/** Where the list of every app and hub lives. */
export const APPS_PATH = "/apps";

export function UnavailablePage(): ReactNode {
  return (
    <NotHerePage
      reason="It may not exist, or it may not be shared with you. If someone sent you this link, ask them to share it with you."
      action={{ label: "Go to Apps", href: APPS_PATH }}
    />
  );
}
