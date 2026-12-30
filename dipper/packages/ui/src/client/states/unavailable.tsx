// The page for a link to an app or hub the person can't open (concept/interface.md#shared-states).
// A missing one and a hidden one look the same on purpose, so the page never shows a title or
// says which it is. Everyone can already see who the admins are, so naming them here tells nobody
// whether there is anything to share. The owner's name would.
import type { ReactNode } from "react";
import { useAdminHelp } from "../data/admin-help.ts";
import { adminsCan } from "../data/person.ts";
import { NotHerePage } from "./not-here.tsx";

/** Where the list of every app and hub lives. */
export const APPS_PATH = "/apps";

const REASON =
  "It may not exist, or it may not be shared with you. If someone sent you this link, ask them to share it with you.";

export function UnavailablePage(): ReactNode {
  const { admin, admins } = useAdminHelp();
  return (
    <NotHerePage
      reason={admin ? REASON : `${REASON} ${adminsCan("help too", admins)}`}
      action={{ label: "Go to Apps", href: APPS_PATH }}
    />
  );
}
