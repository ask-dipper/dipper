// The ask box's editor is a third of the app's code and only the ask box draws with it, so it
// loads when an ask box first shows and not with the page: an app or the Data page opened with
// chat closed never downloads it. Once loaded, an ask box draws with it at once.
import type { ComponentProps, ReactNode } from "react";
import { onDemand } from "../states/on-demand.ts";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { AskBox as LoadedAskBox } from "./ask-box.tsx";

/**
 * The box's outline and placeholder, the size the empty box takes, for the moment its editor takes
 * to load. It takes no typing: the editor takes the keyboard as soon as it shows.
 */
function PendingAskBox({
  placeholder,
  context,
  className,
  model,
  thinking,
}: ComponentProps<typeof LoadedAskBox>): ReactNode {
  const withToolbar = model !== undefined || thinking !== undefined;
  return (
    <div
      aria-busy="true"
      className={cn(
        "relative flex min-w-0 flex-col rounded-[22px] border bg-card p-1.5 pl-4 shadow-card",
        className,
      )}
    >
      {context}
      <div className={withToolbar ? "flex min-w-0 flex-col" : "flex min-w-0 items-end gap-2"}>
        <p className="my-2 min-h-5 min-w-0 flex-1 self-center truncate text-[14px] leading-5 text-fg-3">
          {placeholder}
        </p>
        <div className={cn("size-9 shrink-0", withToolbar ? "mt-1" : "")} />
      </div>
    </div>
  );
}

export const { View: AskBox, preload: loadAskBox } = onDemand(
  async () => (await import("./ask-box.tsx")).AskBox,
  PendingAskBox,
);
