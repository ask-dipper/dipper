// The app's name at the top left of its page (concept/interface.md#app-and-hub-pages): its icon
// and color, its title, and the "⋯" menu. A PNG of the app keeps the icon and title, and leaves
// out the menu, marked [data-export-hidden] (core's render.ts).
import type { Look } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Link } from "../../navigation/router.tsx";
import { objectPath } from "../context/notes-api.ts";
import { Tile } from "../../components/look.tsx";
import { TitleMenu } from "../../shell/slot.tsx";

interface AppHeadingProps {
  readonly title: string;
  readonly look: Look;
  readonly id?: string;
  /** The "⋯" menu's items. Without them there is no button, as on an app never published. */
  readonly menu?: ReactNode;
}

export function AppHeading({ title, look, menu, id }: AppHeadingProps): ReactNode {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Tile look={look} />
      <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
      {menu === undefined ? null : (
        <div data-export-hidden className="-ml-1.5 flex">
          <TitleMenu title={title} menu={menu} />
        </div>
      )}
      {id !== undefined && (
        <Button variant="ghost" size="sm" data-export-hidden asChild>
          <Link href={objectPath(`app:${id}`)}>Context</Link>
        </Button>
      )}
    </div>
  );
}
