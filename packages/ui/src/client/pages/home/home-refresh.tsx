// The button beside "As of" on Home that reads the tiles' numbers again now
// (concept/interface.md#home-mirror), for an admin or a developer who doesn't want to wait for
// the schedule, as after a late load. A failure is said beside it.
import { RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { useAction } from "../../data/action.ts";

export type HomeRefreshApi = Pick<Api, "refreshHome">;

interface HomeRefreshProps {
  readonly api: HomeRefreshApi;
  /** Called once the numbers were read again, so the tiles show them. */
  readonly onDone: () => void;
}

export function HomeRefresh({ api, onDone }: HomeRefreshProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  const label = busy ? "Refreshing the numbers" : "Refresh the numbers";
  return (
    <>
      {problem === undefined ? null : (
        <span role="alert" className="text-bad">
          {problem}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="self-center text-fg-3"
        title={label}
        aria-label={label}
        disabled={busy}
        onClick={() => {
          run(async () => api.refreshHome().then(onDone));
        }}
      >
        <RefreshCwIcon aria-hidden="true" className={cn(busy && "animate-spin")} />
      </Button>
    </>
  );
}
