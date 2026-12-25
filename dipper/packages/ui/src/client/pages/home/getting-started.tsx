// Home's first steps and what's new, in one widget (concept/interface.md#first-steps-and-news).
import type { HomeSteps } from "@dipper/core/browser";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { NewsList, StepList } from "../../components/first-steps.tsx";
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
          {(steps) => <Lists {...steps} short={short} />}
        </Loaded>
      </div>
      {short ? null : (
        <Link
          href="/help"
          className="-mx-3.5 -mb-3.5 flex shrink-0 items-center justify-between border-t px-3.5 py-2.5 text-caption font-medium text-fg-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {chat === undefined ? "Help and docs" : "Help, docs and your AI limit"}
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      )}
    </>
  );
}

function Lists({ list, news, short }: HomeSteps & { readonly short: boolean }): ReactNode {
  const { show } = useDesk();
  if (list === undefined && news.length === 0) {
    return <p className="text-label text-fg-2">Nothing new in Dipper this month.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {list === undefined ? null : (
        <StepList
          list={list}
          short={short}
          onHome={() => {
            show({ kind: "publish" });
          }}
        />
      )}
      {news.length === 0 || (short && list !== undefined) ? null : <NewsList news={news} />}
    </div>
  );
}
