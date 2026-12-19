// The row under the top bar (concept/interface.md#app-and-hub-pages). Inputs wrap on the
// left. "As of" and the page's buttons stay together on the right and wrap below the inputs
// only when the two columns can't fit. "As of" opens Data health.
import { InspectButton } from "../inspection.tsx";
import { pathOf, type App } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { AsOfTime } from "../components/as-of-time.tsx";
import { useCoverage } from "../inputs/coverage.tsx";
import { AddSegments } from "../inputs/add-segments.tsx";
import { useEdit } from "../data/app-edit.ts";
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

function emptyBar({ app, children, asOf }: FilterBarProps, editing: boolean) {
  return (
    !editing &&
    Object.keys(app.inputs ?? {}).length === 0 &&
    (children === null || children === undefined) &&
    asOf === undefined
  );
}
export function FilterBar(props: FilterBarProps): ReactNode {
  const { app, onChange, asOf, timezone, actions, children } = props;
  const editing = useEdit() !== undefined;
  const mapping = useCoverage()?.mapping;

  // Buttons that draw nothing leave the element empty, which hides it and its rule.
  const tools =
    actions === undefined ? null : (
      <div data-export-hidden data-tools className="flex items-center gap-0.5 empty:hidden">
        <InspectButton id={`app:${app.id}`} label="App context" />
        {actions}
      </div>
    );
  if (emptyBar(props, editing)) {
    // Nothing to filter by: the buttons alone.
    return tools === null ? null : (
      <div className="flex justify-end has-[[data-tools]:empty]:hidden">{tools}</div>
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
      <div className="flex min-w-0 grow basis-48 flex-wrap items-start gap-x-4 gap-y-2 empty:hidden">
        <InputBar app={app} onChange={onChange} />
        {editing && !mapping ? <AddSegments /> : null}
        {children}
      </div>
      {mapping ? null : (
        <Toolbar asOf={asOf} timezone={timezone}>
          {tools}
        </Toolbar>
      )}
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
    <div className="ml-auto flex min-h-8 shrink-0 items-center gap-3">
      {asOf === undefined ? null : <AsOf asOf={asOf} timezone={timezone} />}
      {children === null ? null : (
        <div className="flex items-center border-l pl-2.5 has-[[data-tools]:empty]:hidden">
          {children}
        </div>
      )}
    </div>
  );
}
