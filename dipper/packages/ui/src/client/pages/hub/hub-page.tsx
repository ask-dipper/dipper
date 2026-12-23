// Read the hub while its tabs download. Switching tabs keeps the same open hub.
import { useCallback, type ReactNode } from "react";
import { api as dipperApi } from "../../api.ts";
import { useHubChanges } from "../../data/change-signal.ts";
import { Opening } from "../../states/opening.tsx";
import type { PageApi } from "./opened-hub.tsx";

interface HubPageProps {
  readonly hub: string;
  /** The open tab's app. Without it, the hub opens on its first tab. */
  readonly app?: string | undefined;
  readonly api?: PageApi;
}

export function HubPage({ hub, app, api = dipperApi }: HubPageProps): ReactNode {
  // The agent's change to the hub opens it afresh.
  const changes = useHubChanges();
  return <OpenedPage key={`${hub}:${String(changes)}`} hub={hub} app={app} api={api} />;
}

interface OpenedPageProps extends Required<Omit<HubPageProps, "app">> {
  readonly app: string | undefined;
}

function OpenedPage({ hub: id, app, api }: OpenedPageProps): ReactNode {
  const open = useCallback(
    async () => Promise.all([api.getHub(id), import("./opened-hub.tsx")]),
    [api, id],
  );
  return (
    <Opening api={api} open={open}>
      {([hub, { OpenedHub }], setting) => (
        <OpenedHub hub={hub} app={app} page={{ api, ...setting }} />
      )}
    </Opening>
  );
}
