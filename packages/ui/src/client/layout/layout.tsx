// The app's layout (concept/apps.md#layout): components on a grid of 12 columns and 20-pixel rows,
// each at its own column, row, width and height, or one component filling the page. Below 48rem
// of content width, which the docked chat takes from too, the components stack in one column, in
// the file's order, at their own heights. With `edit`, an editor drags a component by its title
// bar or grip and resizes it by its edges (layout/edit): it follows the pointer, the others make
// room as it goes, and components glide to their new places when the layout changes.
import { memo, useMemo, useRef, useState, type ReactNode } from "react";
import {
  blocksOf,
  COLUMNS,
  GAP_PX,
  ROW_PX,
  smallestSize,
  withBlocks,
  type App,
  type Component,
} from "@dipper/core/browser";
import { ComponentView } from "../components/kinds/component.tsx";
import { tileDatasets } from "../data/use-datasets.ts";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { SharedScalesProvider } from "../components/shared-scales.tsx";
import {
  DockedMenu,
  MenuProvider,
  type MenuControl,
  type OpenMenu,
} from "../components/edit/menu.tsx";
import { EditProvider, type SendOp } from "../data/app-edit.ts";
import { previewed, type Gesture } from "./edit/gestures.ts";
import { useGlide } from "./edit/glide.ts";
import { InsertRows } from "./edit/insert.tsx";
import { Handles } from "./edit/handles.tsx";
import { Outline, SizeBadge } from "./edit/outline.tsx";
import { usePending } from "./edit/pending.ts";
import { useGestures } from "./edit/use-gestures.ts";
import { useKeys } from "./edit/use-keys.ts";
import { heightOf, px } from "./edit/metrics.ts";

interface LayoutProps {
  readonly layout: App["layout"];
  /** Sends the op a gesture ends in. Without it the layout only shows the app. */
  readonly edit?: SendOp | undefined;
}

export function Layout({ layout, edit }: LayoutProps): ReactNode {
  // Charts on the page whose y_axis names one scale draw on one range (shared-scales.tsx).
  return <SharedScalesProvider>{laidOut(layout, edit)}</SharedScalesProvider>;
}

function laidOut(layout: App["layout"], edit: SendOp | undefined): ReactNode {
  if (!Array.isArray(layout)) {
    // A component that fills the page has nothing to drag, but takes hand edits all the same.
    return (
      <HandEdits edit={edit}>
        <div className="relative min-h-0 min-w-0 flex-1">
          <ComponentView component={layout.fill} />
        </div>
      </HandEdits>
    );
  }
  return <Grid components={layout} edit={edit} />;
}

/**
 * Gives the components the way to send an op and their Edit menus while the layout is edited
 * (concept/apps.md#hand-edits), with the menu that floats over the page's right edge.
 */
function HandEdits({ edit, children }: { edit: SendOp | undefined; children: ReactNode }) {
  const menus = useMenus(edit !== undefined);
  return (
    <EditProvider value={edit}>
      <MenuProvider value={menus}>
        <div className="flex min-h-0 flex-1">
          {children}
          <DockedMenu />
        </div>
      </MenuProvider>
    </EditProvider>
  );
}

/** Custom properties for the classes below to read, which React's style type doesn't list. */
type Vars = Record<`--${string}`, string>;

/**
 * Rows have no gap of their own. Each tile is one gutter shorter than its rows and keeps the
 * gutter below it, so tiles with the same height line up, side by side and stacked alike. The
 * grid takes the last gutter back. During a gesture only the pointer's place matters, so nothing
 * in the grid answers it, and the cursor says what is held.
 */
const GRID =
  "relative grid grid-cols-1 gap-x-(--gap) -mb-(--gap) @3xl:grid-cols-(--columns) @3xl:auto-rows-(--row) data-[gesture]:select-none data-[gesture]:**:pointer-events-none data-[gesture=move]:cursor-grabbing data-[gesture=right]:cursor-ew-resize data-[gesture=bottom]:cursor-ns-resize data-[gesture=corner]:cursor-nwse-resize";

const GRID_VARS: Vars = {
  "--gap": px(GAP_PX),
  "--row": px(ROW_PX),
  "--columns": `repeat(${String(COLUMNS)}, minmax(0, 1fr))`,
};

/** A held tile sits above the others, and one picked up to move looks lifted. */
const TILE =
  "group/tile relative mb-(--gap) h-(--tile-height) min-h-0 min-w-0 @3xl:col-(--tile-columns) @3xl:row-(--tile-rows) data-[held]:z-10 data-[held=move]:rounded-card data-[held=move]:opacity-90 data-[held=move]:shadow-pop";

/** Where the tile sits side by side, and the height it has there and stacked. */
function tileVars({ x, y, w, h }: NonNullable<Component["at"]>): Vars {
  return {
    "--tile-columns": `${String(x + 1)} / span ${String(w)}`,
    "--tile-rows": `${String(y + 1)} / span ${String(h)}`,
    "--tile-height": px(heightOf(h)),
  };
}

/** What a component draws with: everything but its place. */
const drawnWith = ({ at: _at, ...component }: Component): string => JSON.stringify(component);

/**
 * A component as the layout draws it. A move draws the grid again, but not the components in it:
 * a chart is drawn again only by its own data, wherever it sits.
 */
const Drawn = memo(
  function Drawn({ component }: { component: Component }) {
    const page = usePage();
    const select = useMemo(() => tileDatasets(component), [component]);
    return <TileView {...page} component={component} datasets={select(page.datasets)} />;
  },
  (before, after) =>
    before.component === after.component ||
    drawnWith(before.component) === drawnWith(after.component),
);

/** Give the tile the same page until one of its reads or a shared setting changes. */
const TileView = memo(function TileView({ component, ...page }: Page & { component: Component }) {
  return (
    <TilePageProvider value={page}>
      <ComponentView component={component} />
    </TilePageProvider>
  );
});

/** What a gesture holds: "move", or the edges a resize drags. */
const holdOf = (gesture: Gesture): string => (gesture.kind === "move" ? "move" : gesture.edges);

/**
 * The layout while a gesture holds a component: the others moved around the place it aims at.
 * The components keep their order, so the page moves no elements about, only where they sit.
 */
function around(components: readonly Component[], gesture: Gesture | undefined): Component[] {
  if (gesture === undefined) {
    return [...components];
  }
  const blocks = previewed(blocksOf([...components]), gesture);
  const order = new Map(components.map(({ id }, index) => [id, index]));
  const rank = (id: string): number => order.get(id) ?? Infinity;
  return withBlocks(
    components,
    blocks.toSorted((a, b) => rank(a.id) - rank(b.id)),
  );
}

interface GridProps {
  readonly components: readonly Component[];
  readonly edit: SendOp | undefined;
}

function Grid({ components, edit }: GridProps): ReactNode {
  const container = useRef<HTMLDivElement>(null);
  const pending = usePending(components, edit);
  const ops = edit === undefined ? undefined : pending.edit;
  const { gesture, onPointerDown } = useGestures(container, pending.components, ops);
  const drawn = useMemo(() => around(pending.components, gesture), [pending.components, gesture]);
  const held = gesture?.start.id;
  useGlide(container, drawn, held);
  const keys = useKeys(container, pending.components, ops);
  return (
    <HandEdits edit={ops}>
      <div className="@container min-w-0 flex-1">
        <div
          ref={container}
          data-layout
          data-gesture={gesture === undefined ? undefined : holdOf(gesture)}
          className={GRID}
          style={GRID_VARS}
          onPointerDown={onPointerDown}
          onKeyDown={keys.onKeyDown}
          onDoubleClick={keys.onDoubleClick}
        >
          {ops && !gesture ? <InsertRows components={drawn} edit={ops} /> : null}
          {gesture === undefined ? null : (
            <Outline className={TILE} style={tileVars(gesture.target)} />
          )}
          {drawn.map((component) => (
            <Tile
              key={component.id}
              component={component}
              editable={edit !== undefined}
              held={component.id === held ? gesture : undefined}
            />
          ))}
        </div>
        {/* What a key press did, for a screen reader. */}
        <p role="status" aria-live="polite" className="sr-only">
          {keys.said}
        </p>
      </div>
    </HandEdits>
  );
}

/** The cards' Edit menus, of which one at most is open, and none while the layout isn't edited. */
function useMenus(editing: boolean): MenuControl | undefined {
  const [opened, open] = useState<OpenMenu>();
  const { app } = usePage();
  // Forget a removed card so Undo restores it without reopening its menu.
  if (
    opened !== undefined &&
    (!editing || (Array.isArray(app.layout) && !app.layout.some(({ id }) => id === opened.id)))
  ) {
    open(undefined);
  }
  return useMemo(() => (editing ? { opened, open } : undefined), [editing, opened]);
}

interface TileProps {
  readonly component: Component;
  readonly editable: boolean;
  /** The gesture that holds this component. */
  readonly held: Gesture | undefined;
}

/** A component's place in the layout. One with no place, which core refuses, takes a full row. */
function Tile({ component, editable, held }: TileProps): ReactNode {
  const { at } = component;
  return (
    <div
      data-tile={component.id}
      data-editable={editable ? "" : undefined}
      data-held={held === undefined ? undefined : holdOf(held)}
      className={TILE}
      style={at === undefined ? undefined : tileVars(at)}
    >
      <Drawn component={component} />
      {editable && at !== undefined ? (
        <Handles
          title={component.title ?? component.id}
          size={at}
          fixed={component.type === "section"}
          min={smallestSize(component.type)}
          x={at.x}
        />
      ) : null}
      {held?.kind === "resize" ? <SizeBadge size={held.target} /> : null}
    </div>
  );
}
