// The row under the top bar, straight on the page (concept/interface.md#app-and-hub-pages): the app's inputs on the
// left, and on the right a toolbar of "As of 6:00 AM" and the page's buttons, such as its exports.
// The inputs wrap within their own column, so long filters never push the toolbar onto another
// row; on a phone the toolbar sits above the inputs. "As of" opens the Data health page, which says
// how fresh each source is.
import { InspectButton } from "../inspection.tsx";
import { pathOf, type App } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { AsOfTime } from "../components/as-of-time.tsx";
import { InputBar } from "../inputs/input-bar.tsx";
import { Link } from "../navigation/router.tsx";

interface FilterBarProps {
  readonly app: App;
  readonly onChange: (name: string, value: unknown) => void;
  /** The time the page's data is complete up to, as an ISO instant, when it is known. */
  readonly asOf: string | undefined;
  /** The client's time zone, which the time is shown in. */
  readonly timezone: string;
  /** The page's buttons, which a PNG of the app leaves out. A view in a chat has none. */
  readonly actions?: ReactNode;
  /** What follows the controls, such as a hub's filters that don't apply to this tab. */
  readonly children?: ReactNode;
}

export function FilterBar(props: FilterBarProps): ReactNode {
  const { app, onChange, asOf, timezone, actions, children } = props;
  const notes = children !== undefined && children !== null;
  // Buttons that draw nothing leave the element empty, which hides it and its rule.
  const tools =
    actions === undefined ? null : (
      <div data-export-hidden data-tools className="flex items-center gap-0.5 empty:hidden">
        <InspectButton id={`app:${app.id}`} label="App context" />
        {actions}
      </div>
    );
  if (Object.keys(app.inputs ?? {}).length === 0 && !notes && asOf === undefined) {
    // Nothing to filter by: the buttons alone.
    return tools === null ? null : (
      <div className="flex justify-end has-[[data-tools]:empty]:hidden">{tools}</div>
    );
  }
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 max-sm:w-full">
        <InputBar app={app} onChange={onChange} />
        {children}
      </div>
      <Toolbar asOf={asOf} timezone={timezone}>
        {tools}
      </Toolbar>
    </div>
  );
}

/** How complete the page's data is, opening the Data health page. */
function AsOf({ asOf, timezone }: { asOf: string; timezone: string }) {
  return (
    <p className="text-[12.5px] whitespace-nowrap text-fg-3 tabular-nums">
      <Link
        href={pathOf({ page: "data-health" })}
        className="rounded-sm hover:text-fg-2 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <AsOfTime asOf={asOf} timezone={timezone} />
      </Link>
    </p>
  );
}

interface ToolbarProps {
  readonly asOf: string | undefined;
  readonly timezone: string;
  readonly children: ReactNode;
}

/** "As of" and the page's buttons, in a column of their own that long filters can't move. */
function Toolbar({ asOf, timezone, children }: ToolbarProps) {
  return (
    <div className="flex min-h-8 shrink-0 items-center justify-end gap-3 max-sm:order-first">
      {asOf === undefined ? null : <AsOf asOf={asOf} timezone={timezone} />}
      {children === null ? null : (
        <div className="flex items-center border-l pl-2.5 has-[[data-tools]:empty]:hidden">
          {children}
        </div>
      )}
    </div>
  );
}
