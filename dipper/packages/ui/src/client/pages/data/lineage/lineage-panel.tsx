// Connects the Data page's lazy lineage cache and clock to LineageExplorer and handles
// cross-layer navigation via ?view=lineage.
import { resolveLineageNodeId, type LineageNode, type LineageTarget } from "@dipper/core/browser";
import type { ReactNode } from "react";
import type { Api } from "../../../api.ts";
import { useClock } from "../../../data/clock.ts";
import { navigate } from "../../../navigation/router.tsx";
import { LoadingLine } from "../../../states/skeleton.tsx";
import { TileError } from "../../../states/tile-states.tsx";
import { useLineage } from "../layers.tsx";
import { LineageExplorer } from "./lineage-explorer.tsx";
import type { RulesApi } from "./refresh-trial.tsx";
import { withLineageParam } from "./lineage-view-url.ts";

export type LineagePanelApi = Pick<Api, "calendar"> & RulesApi;

interface LineagePanelProps {
  readonly target: LineageTarget;
  readonly api: LineagePanelApi;
}

export function LineagePanel({ target, api }: LineagePanelProps): ReactNode {
  const { load, refresh, show, setShow, builds } = useLineage();
  const clock = useClock(api);

  if (load.state === "loading") {
    return (
      <div className="pt-2">
        <LoadingLine />
      </div>
    );
  }
  if (load.state === "failed") {
    return (
      <TileError heading="Couldn’t load lineage." message={load.message} onRetry={load.retry} />
    );
  }

  const focusId = resolveLineageNodeId(load.value, target);
  if (focusId === undefined) {
    return (
      <p className="py-6 text-label text-fg-2">
        This item isn’t connected in the workspace lineage yet.
      </p>
    );
  }

  const handleFocus = (node: LineageNode) => {
    if (node.href !== undefined) {
      navigate(withLineageParam(node.href));
    }
  };
  const handleOpen = (node: LineageNode) => {
    if (node.href !== undefined) {
      navigate(node.href);
    }
  };

  return (
    <LineageExplorer
      graph={load.value}
      focusId={focusId}
      clock={clock}
      onFocusNode={handleFocus}
      onOpenNode={handleOpen}
      onRefresh={refresh}
      initialShow={show}
      onShow={setShow}
      builds={builds}
      rules={api}
    />
  );
}
