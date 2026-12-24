// The switch that turns AI chat off for the whole workspace, and on again. Off asks first, since it
// stops things for everyone.
import type { AiSettings } from "@dipper/core/browser";
import { useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { Switch } from "../../../components/switch.tsx";
import { useAction } from "../../../data/action.ts";
import { Problem } from "../../../states/problem.tsx";
import type { AiProps } from "./page-state.ts";

type ChatSwitchProps = Pick<AiProps, "api" | "settings" | "keep">;

/** What the switch does from where it is now. */
function aboutSwitch({ enabled, pinnedModel }: AiSettings): string {
  if (enabled) {
    return "Turning it off stops Ask, routines and app summaries for everyone. Conversations, models, keys and limits are kept.";
  }
  return pinnedModel === undefined
    ? "Ask, routines and app summaries are stopped for everyone. Turning it on brings them back as they were."
    : `Chat still answers, because the server was started with ${pinnedModel}. Once it’s started without that model, Ask, routines and app summaries stop for everyone.`;
}

export function ChatSwitch({ api, settings, keep }: ChatSwitchProps): ReactNode {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const { busy, problem, run } = useAction({ again: true });
  const change = async (enabled: boolean): Promise<void> => {
    keep(await api.setAiModels({ enabled }));
  };
  return (
    <div className="flex items-start gap-6 px-5 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-[13.5px] font-medium text-foreground">
          AI chat
        </label>
        <p id={`${id}-about`} className="text-[12.5px] text-pretty text-fg-3">
          {aboutSwitch(settings)}
        </p>
        <Problem text={problem} />
      </div>
      <Switch
        ref={button}
        id={id}
        aria-describedby={`${id}-about`}
        className="mt-0.5"
        checked={settings.enabled}
        aria-disabled={busy}
        onCheckedChange={(on) => {
          if (on) {
            run(async () => change(true));
          } else {
            setAsking(true);
          }
        }}
      />
      {asking ? (
        <TurnOff
          pinnedModel={settings.pinnedModel}
          returnFocusTo={button}
          onSubmit={async () => change(false)}
          onClose={() => {
            setAsking(false);
          }}
        />
      ) : null}
    </div>
  );
}

type TurnOffProps = { readonly pinnedModel: string | undefined } & Pick<
  ComponentProps<typeof ActionDialog>,
  "returnFocusTo" | "onSubmit" | "onClose"
>;

/** Names what stops for everyone, and what is kept, before chat goes off. */
function TurnOff({ pinnedModel, ...dialog }: TurnOffProps): ReactNode {
  return (
    <ActionDialog
      {...dialog}
      title="Turn AI chat off?"
      description={
        pinnedModel === undefined
          ? "This is for everyone in the workspace, until an admin turns it on again."
          : `The server was started with ${pinnedModel}, so chat goes on for now. Once it’s started without that model:`
      }
      submit={{ label: "Turn off", busy: "Turning off…" }}
      destructive
    >
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-pretty">
        <li>Ask stops for everyone. Answers already under way finish.</li>
        <li>Routines and app summaries pause.</li>
        <li>Conversations are kept, and come back when chat is on again.</li>
      </ul>
    </ActionDialog>
  );
}
