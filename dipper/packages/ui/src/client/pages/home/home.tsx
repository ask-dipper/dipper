// Home is one personal grid. A narrow viewport folds the same items without changing the layout.
import {
  DESK_COLUMNS,
  DESK_ROWS,
  foldDesk,
  homeTileAt,
  type HomeDesktop,
  type HomeTile,
} from "@dipper/core/browser";
import { BookOpenIcon, ImageIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import { useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as dipperApi, type Api } from "../../api.ts";
import { useToast } from "../../components/toast.tsx";
import { listOf, useLoad, type Change } from "../../data/load.ts";
import { useRefreshedAt } from "../../data/refresh.ts";
import { Loaded } from "../../states/loaded.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Bar } from "./bar.tsx";
import { DeskContext, useDesk, useDeskData, type Desk } from "./desk.ts";
import { DragContext, useDrag, useDragging } from "./drag.ts";
import { PANE, scaleOf, type Area } from "./frames.ts";
import { MenuItem, RightClick } from "./menus.tsx";
import { Panels } from "./panels.tsx";
import { SCENES, skyAt, Wallpaper } from "./scene.tsx";
import { DeskTile, InHand } from "./tiles.tsx";

const WALL = "h-[calc(100dvh-var(--chrome,0px))] min-h-[560px] overflow-hidden";
const FOLDS = 900;
/** The grid's `p-2` on both sides. */
const GUTTERS = 16;
interface Props {
  readonly api: Api;
  readonly now: Date;
  readonly change: Change<HomeDesktop>;
  readonly reload: () => void;
  readonly desktop: HomeDesktop;
}

function useSize(): [(node: HTMLElement | null) => void, Area] {
  const [size, setSize] = useState<Area>({ w: 0, h: 0 });
  const [element, setElement] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!element) {
      return undefined;
    }
    const measure = (): void => {
      setSize({ w: element.clientWidth, h: element.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return [setElement, size];
}

/** Opens the guide to Home beside it, in a new tab. */
function UsingHome(): ReactNode {
  return (
    <MenuItem
      icon={BookOpenIcon}
      onSelect={() => {
        window.open("/docs/home.html", "_blank", "noopener,noreferrer");
      }}
    >
      Using Home
    </MenuItem>
  );
}

function HillsMenu(): ReactNode {
  const {
    desktop: { layout, canSave },
    edit,
    show,
    narrow,
  } = useDesk();
  const next = SCENES[(SCENES.findIndex(({ id }) => layout.scene === id) + 1) % SCENES.length];
  if (!canSave) {
    return <UsingHome />;
  }
  return (
    <>
      <MenuItem
        icon={PlusIcon}
        onSelect={() => {
          show({ kind: "add" });
        }}
      >
        Add widgets and shortcuts
      </MenuItem>
      {!narrow ? (
        <MenuItem
          icon={LayoutGridIcon}
          onSelect={() => {
            edit({ op: "tidy" });
          }}
        >
          Tidy up
        </MenuItem>
      ) : null}
      <MenuItem
        icon={ImageIcon}
        onSelect={() => {
          edit({ op: "wallpaper", scene: next?.id ?? "hills", sky: layout.sky });
        }}
      >
        Next wallpaper
      </MenuItem>
      <UsingHome />
    </>
  );
}

function shown(items: HomeTile[], desk: Desk): HomeTile[] {
  const visible =
    desk.chat === undefined
      ? items
          .filter((each) => !["ask", "chats", "chat", "skill"].includes(each.kind))
          .map((item) =>
            item.kind === "folder"
              ? {
                  ...item,
                  inside: item.inside.filter(
                    (icon) => icon.kind !== "chat" && icon.kind !== "skill",
                  ),
                }
              : item,
          )
      : items;
  if (desk.desktop.canSave) {
    return visible;
  }
  // Without a store, list every available app so Home still opens them.
  return [
    ...visible,
    ...listOf(desk.apps).map((app) =>
      homeTileAt({ id: `browse-app-${app.id}`, kind: "app", target: app.id }),
    ),
    ...listOf(desk.hubs).map((hub) =>
      homeTileAt({ id: `browse-hub-${hub.id}`, kind: "hub", target: hub.id }),
    ),
  ];
}

function Grid({ width }: { readonly width: number }): ReactNode {
  const desk = useDesk();
  const { drag, grid } = useDrag();
  const items = shown(drag?.items ?? desk.desktop.layout.items, desk);
  const cols = desk.narrow ? Math.min(8, Math.max(3, Math.floor(width / 105))) : DESK_COLUMNS;
  const folded = desk.narrow || !desk.desktop.canSave;
  const view = folded ? foldDesk(items, cols) : { items, rows: DESK_ROWS };
  return (
    <RightClick menu={<HillsMenu />}>
      <div
        className={cn(
          "absolute inset-0 p-2",
          folded ? "overflow-y-auto" : "desk-room flex items-center justify-center",
        )}
      >
        <div
          ref={grid}
          data-home-grid=""
          data-folded={folded}
          className="desk-pane relative mx-auto size-full"
          style={
            folded
              ? { height: view.rows * 118, maxWidth: PANE.maxWidth }
              : { ...PANE, zoom: desk.scale }
          }
        >
          {items.length === 0 && desk.desktop.canSave ? (
            <Button
              variant="outline"
              className="absolute top-1/3 left-1/2 -translate-x-1/2"
              onClick={() => {
                desk.show({ kind: "add" });
              }}
            >
              <PlusIcon />
              Add something to Home
            </Button>
          ) : null}
          {view.items.map((item) => (
            <DeskTile key={item.id} item={item} cols={cols} rows={view.rows} />
          ))}
        </div>
      </div>
    </RightClick>
  );
}

function Desktop(props: Props): ReactNode {
  const [notice, toast] = useToast();
  const [ref, { w: width, h: height }] = useSize();
  const narrow = width > 0 && width < FOLDS;
  const folded = narrow || !props.desktop.canSave;
  const scale = folded ? 1 : scaleOf({ w: width - GUTTERS, h: height - GUTTERS });
  const data = useDeskData({ ...props, toast });
  const drag = useDragging({ ...data, narrow });
  const { scene, sky } = props.desktop.layout;
  return (
    <DeskContext value={{ ...data, narrow, scale, dragging: drag.drag !== undefined }}>
      <DragContext value={drag}>
        <Wallpaper scene={scene} sky={sky === "now" ? skyAt(props.now) : sky} className={WALL}>
          <div ref={ref} className="relative min-h-0 flex-1">
            <main aria-label="Home" className="contents">
              <h1 className="sr-only">Home</h1>
              <Grid width={width} />
            </main>
            <Panels />
          </div>
          <Bar compact={width > 0 && width < 680} />
          <InHand />
          {notice}
        </Wallpaper>
      </DragContext>
    </DeskContext>
  );
}

interface HomePageProps {
  readonly api?: Api;
  readonly now?: Date | undefined;
}

export function HomePage({ api = dipperApi, now }: HomePageProps): ReactNode {
  usePageTitle("Home");
  const at = useRefreshedAt(now === undefined ? 60_000 : undefined);
  const clock = now ?? new Date(at);
  const [revision, read] = useState(0);
  const reload = useCallback(() => {
    read((value) => value + 1);
  }, []);
  const layout = useLoad(api.getHomeLayout, { again: revision });
  const placeholder = (
    <Wallpaper scene="hills" sky={skyAt(clock)} className={WALL}>
      <span
        role="status"
        className="m-auto rounded-control bg-card px-4 py-2 text-body text-fg-2 shadow-card"
      >
        Opening Home…
      </span>
    </Wallpaper>
  );
  return (
    <Loaded load={layout} skeleton={placeholder} heading="Couldn’t open Home.">
      {(desktop) => (
        <Desktop desktop={desktop} api={api} now={clock} change={layout.change} reload={reload} />
      )}
    </Loaded>
  );
}
