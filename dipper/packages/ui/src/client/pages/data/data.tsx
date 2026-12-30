// The Data page (concept/interface.md, "Data page"), which the avatar menu opens: the cubes a
// person's groups can query behind the heading, one cube's rows across the page, and what each
// column means behind its heading. Only admins and whoever reads the warehouse may open it. A developer can
// change a cube's icon. Cube decides what a person sees, so a cube or column a person can't see
// is only counted.
import type { CubeList } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { Pond } from "../../brand/pond.tsx";
import { usePageChat } from "../../page-chat.ts";
import { useLoad } from "../../data/load.ts";
import { useToast } from "../../components/toast.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Browse } from "./browse.tsx";
import type { CubeDraftApi } from "./cube-draft-panel.tsx";
import type { CubeDraftKind } from "../../drafts/cube-kinds.ts";
import { useKeptDrafts } from "../../drafts/use-kept-drafts.ts";
import type { LineagePanelApi } from "./lineage/lineage-panel.tsx";
import { LayerLoading, LayerLine, LayerOf, LayersKnown, type LayersApi } from "./layers.tsx";
import { joinedTo } from "./view.ts";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

/** The commands the page reads. Tests and stories pass their own. */
type DataApi = Pick<
  Api,
  "organizeCubes" | "listCubes" | "runQuery" | "setCubeIcon" | "listKeptDrafts"
> &
  CubeDraftApi &
  LayersApi &
  LineagePanelApi;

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
  readonly list: CubeList;
  /** Told the cube's new icon once it is saved. */
  readonly onIcon: (cube: string, icon: string) => void;
  readonly named?: string;
  readonly changesIcons: boolean;
  readonly layers: boolean;
  readonly drafts: readonly CubeDraftKind[];
  readonly api: DataApi;
}

/** Lead with what a developer wants to ask, not how a cube will be built. */
function EmptyCubes({ author, restricted }: { author: boolean; restricted: boolean }): ReactNode {
  const say = useWording(DATA);
  const chat = usePageChat();
  if (restricted) {
    return <p className="text-body text-fg-2">{say("noCubes")}</p>;
  }
  return (
    <section className="flex min-h-[60dvh] flex-col items-center justify-center px-4 py-10 text-center">
      <Pond still />
      <h1 className="mt-6 text-headline font-semibold tracking-tight">No cubes yet</h1>
      {author ? (
        <p className="mt-2 max-w-sm text-body leading-relaxed text-pretty text-fg-2">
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
  const { list, named, changesIcons, layers, api } = props;
  const drafts = useKeptDrafts(api, props.drafts);
  const [toast, notify] = useToast();
  return (
    <>
      <LayerOf
        layer={layers ? "cubes" : undefined}
        all={list.cubes}
        named={named}
        none={<EmptyCubes author={changesIcons} restricted={list.restrictedCubes > 0} />}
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
              props.onIcon(cube.name, icon);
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
  // Only someone who reads the warehouse sees the layers row, so only then are the models read for it.
  return layers ? <LayersKnown api={api}>{page}</LayersKnown> : page;
}

function CubesPage(props: DataPageProps): ReactNode {
  const [again, setAgain] = useState(0);
  const { cube, changesIcons = true, layers = false, drafts = [], api = dipperApi } = props;
  usePageTitle("Data");
  const cubes = useLoad(
    useCallback(async () => api.listCubes(), [api]),
    { again },
  );
  const layer = layers ? "cubes" : undefined;
  return (
    <Loaded
      load={cubes}
      skeleton={<LayerLoading layer={layer} />}
      failed={({ message, retry }) => (
        <LayerLine layer={layer}>
          <CardError heading="Couldn’t load the data." message={message} onRetry={retry} />
        </LayerLine>
      )}
    >
      {(list) => (
        <CubeContent
          viewer={props.viewer ?? ""}
          refresh={() => {
            setAgain((count) => count + 1);
          }}
          list={list}
          onIcon={(name, icon) => {
            cubes.change((now) => ({
              ...now,
              cubes: now.cubes.map((each) => (each.name === name ? { ...each, icon } : each)),
            }));
          }}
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
