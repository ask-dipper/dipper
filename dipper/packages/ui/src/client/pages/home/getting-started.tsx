// Home's first steps, in a widget (concept/interface.md#first-steps-and-news).
import type { HomeSteps } from "@dipper/core/browser";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { AllDone } from "../../brand/all-done.tsx";
import { StepList } from "../../components/first-steps.tsx";
import { useLoad } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { icons, useDesk } from "./desk.ts";

/** What can finish a step while Home is open, so the list reads again when it changes. */
function useDone(): number {
  const { chat, desktop } = useDesk();
  const pins = icons(desktop.layout.items).filter(({ kind }) => kind === "app" || kind === "hub");
  return pins.length + (chat?.conversations?.length ?? 0) + desktop.starterVersion;
}

/** With `short`, a tile one row high shows only the next step. */
export function GettingStarted({ short }: { readonly short: boolean }): ReactNode {
  const { api, chat } = useDesk();
  const load = useLoad(api.getHomeSteps, { again: useDone() });
  return (
    <>
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
        <Loaded load={load} tile={{ skeleton: <LoadingLine />, compact: true }}>
          {(steps) => <Steps list={steps.list} short={short} />}
        </Loaded>
      </div>
      {short ? null : (
        <Link
          href="/help"
          className="-mx-3.5 -mb-3.5 flex shrink-0 items-center justify-between border-t px-3.5 py-2.5 text-caption font-medium text-fg-2 hover:bg-hover -outline-offset-3"
        >
          {chat === undefined ? "Help and docs" : "Help, docs and your AI limit"}
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      )}
    </>
  );
}

/** Every step is done, so the widget has nothing left to say. */
function Finished({ short }: Pick<StepsProps, "short">): ReactNode {
  return (
    <div
      className={cn(
        "flex h-full items-center justify-center",
        short ? "gap-3" : "flex-col gap-3 text-center",
      )}
    >
      <AllDone className={short ? "h-12" : "h-44 min-h-12 max-w-3/5 shrink"} />
      <div>
        <p className={cn("font-bold text-foreground", short ? "text-lead" : "text-display")}>
          You’re all done!
        </p>
        <p className={cn("text-fg-2", short ? "text-caption" : "mt-2 text-body")}>
          You can delete this widget.
        </p>
      </div>
    </div>
  );
}

interface StepsProps {
  readonly list: HomeSteps["list"];
  readonly short: boolean;
}

function Steps({ list, short }: StepsProps): ReactNode {
  const { show } = useDesk();
  if (list === undefined) {
    return <Finished short={short} />;
  }
  return (
    <StepList
      list={list}
      short={short}
      onHome={() => {
        show({ kind: "publish" });
      }}
    />
  );
}
