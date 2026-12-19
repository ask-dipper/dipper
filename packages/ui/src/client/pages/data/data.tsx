// The Data page (concept/interface.md, "Data page"), which the avatar menu opens: the cubes a
// person's groups can query behind the heading, one cube's rows across the page, and what each
// column means behind its heading. Only developers and admins may open it. A developer can
// change a cube's icon. Cube decides what a person sees, so a cube or column a person can't see
// is only counted.
import type { CubeList } from "@dipper/core/browser";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { Pond } from "../../brand/pond.tsx";
import { usePageChat } from "../../page-chat.ts";
import { useLoad } from "../../data/load.ts";
import { useOverlay } from "../../data/overlay.ts";
import { useToast } from "../../components/toast.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Browse } from "./browse.tsx";
import { useCubeDrafts } from "./cube-draft-list.tsx";
import type { CubeDraftApi } from "./cube-draft-panel.tsx";
import type { CubeDraftKind } from "../../drafts/cube-kinds.ts";
import { LayerLine, LayerOf, LayersKnown, type LayersApi } from "./layers.tsx";
import { joinedTo } from "./view.ts";

/** The commands the page reads. Tests and stories pass their own. */
type DataApi = Pick<
  Api,
  "organizeCubes" | "listCubes" | "runQuery" | "setCubeIcon" | "listKeptDrafts"
> &
  CubeDraftApi &
  LayersApi;

interface DataPageProps {
  readonly viewer?: string;
  /** The cube in the address. Without one, the page opens on the first cube. */
  readonly cube?: string | undefined;
  /** Whether a cube's icon opens the icons to pick another. An admin only looks. */
  readonly changesIcons?: boolean;
  /** Whether the row of layers shows above the card, which leads to the dbt models. */
  readonly layers?: boolean;
  /** The kinds of draft the person may publish, which show on their cube. */
  readonly drafts?: readonly CubeDraftKind[];
  readonly api?: DataApi;
}

interface LoadedProps {
  readonly viewer: string;
  readonly refresh: () => void;
  readonly list: { readonly value: CubeList };
  readonly named?: string;
  readonly changesIcons: boolean;
  readonly layers: boolean;
  readonly drafts: readonly CubeDraftKind[];
  readonly api: DataApi;
}

/** The list with the icons changed on the page since it loaded. */
function withIcons(list: CubeList, icons: ReadonlyMap<string, string>): CubeList {
  return {
    ...list,
    cubes: list.cubes.map((cube) => ({ ...cube, icon: icons.get(cube.name) ?? cube.icon })),
  };
}

/** Lead with what a developer wants to ask, not how a cube will be built. */
function EmptyCubes({ author, restricted }: { author: boolean; restricted: boolean }): ReactNode {
  const chat = usePageChat();
  if (restricted) {
    return (
      <p className="text-[13.5px] text-fg-2">Your groups can’t see any of the cubes here yet.</p>
    );
  }
  return (
    <section className="flex min-h-[60dvh] flex-col items-center justify-center px-4 py-10 text-center">
      <Pond still />
      <h1 className="mt-6 text-xl font-semibold tracking-tight">No cubes yet</h1>
      {author ? (
        <p className="mt-2 max-w-sm text-[13.5px] leading-relaxed text-pretty text-fg-2">
          What do you want people to be able to ask or chart?{" "}
          <span className="block">Try “Show orders by discount code.”</span>
        </p>
      ) : null}
      {!author || chat === undefined ? null : (
        <Button
          className="mt-5"
          type="button"
          onClick={() => {
            chat.ask({ text: "" });
          }}
        >
          Ask Dipper
        </Button>
      )}
    </section>
  );
}

function CubeContent(props: LoadedProps): ReactNode {
  const { list: loaded, named, changesIcons, layers, api } = props;
  const { values: icons, keep } = useOverlay<string>(loaded);
  const drafts = useCubeDrafts(api, props.drafts);
  const [toast, notify] = useToast();
  // The same cube from one render to the next, so its rows are read again only when it changes.
  const list = useMemo(() => withIcons(loaded.value, icons), [loaded, icons]);
  return (
    <>
      <LayerOf
        layer={layers ? "cubes" : undefined}
        all={list.cubes}
        named={named}
        none={<EmptyCubes author={layers} restricted={list.restrictedCubes > 0} />}
        reason="This data may not exist, or your groups may not be able to see it."
        back={{ label: "Go to Data", href: "/data" }}
      >
        {/* A cube's sort and filters start over when another cube opens. */}
        {(cube) => (
          <Browse
            key={cube.name}
            cube={cube}
            api={api}
            viewer={props.viewer}
            refresh={props.refresh}
            list={list}
            joined={joinedTo(cube, list)}
            changesIcons={changesIcons}
            layers={layers}
            onIcon={(icon) => {
              keep(cube.name, icon);
            }}
            drafts={drafts}
            notify={notify}
          />
        )}
      </LayerOf>
      {toast}
    </>
  );
}

export function DataPage(props: DataPageProps): ReactNode {
  const { layers = false, api = dipperApi } = props;
  const page = <CubesPage {...props} />;
  // Only a developer sees the layers row, so only then are the models read for it.
  return layers ? <LayersKnown api={api}>{page}</LayersKnown> : page;
}

function CubesPage(props: DataPageProps): ReactNode {
  const [again, setAgain] = useState(0);
  const { cube, changesIcons = true, layers = false, drafts = [], api = dipperApi } = props;
  usePageTitle("Data");
  const cubes = useLoad(
    useCallback(async () => api.listCubes(), [api]),
    { keepEqual: false, again },
  );
  const layer = layers ? "cubes" : undefined;
  return (
    <Loaded
      load={cubes}
      skeleton={
        <LayerLine layer={layer}>
          <LoadingLine />
        </LayerLine>
      }
      failed={({ message, retry }) => (
        <LayerLine layer={layer}>
          <CardError heading="Couldn’t load the data." message={message} onRetry={retry} />
        </LayerLine>
      )}
    >
      {(_value, snapshot) => (
        <CubeContent
          viewer={props.viewer ?? ""}
          refresh={() => {
            setAgain((count) => count + 1);
          }}
          list={snapshot}
          {...(cube === undefined ? {} : { named: cube })}
          changesIcons={changesIcons}
          layers={layers}
          drafts={drafts}
          api={api}
        />
      )}
    </Loaded>
  );
}
