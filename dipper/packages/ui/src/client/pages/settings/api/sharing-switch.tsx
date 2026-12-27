// The switch that stops people sharing chats (concept/chat.md#shared-chats). Off asks first, since
// it takes chats from the people invited to them.
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { Switch } from "../../../components/switch.tsx";
import { useAction } from "../../../data/action.ts";
import { useLoad } from "../../../data/load.ts";
import { Problem } from "../../../states/problem.tsx";
import type { AiProps } from "./page-state.ts";

export function SharingSwitch({ api }: Pick<AiProps, "api">): ReactNode {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const load = useLoad(useCallback(async () => api.getChatSharing(), [api]));
  const { busy, problem, run } = useAction({ again: true });
  const change = async (on: boolean): Promise<void> => {
    await api.setChatSharing(on);
    load.change(() => on);
  };
  const on = load.state === "loaded" && load.value;
  return (
    <div className="flex items-start gap-6 px-5 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-body font-medium text-foreground">
          Shared chats
        </label>
        <p id={`${id}-about`} className="text-caption text-pretty text-fg-3">
          People can invite coworkers into a chat. Everyone in it sees all of it, and Dipper answers
          each person with their own access.
        </p>
        <Problem text={load.state === "failed" ? load.message : problem} />
      </div>
      <Switch
        ref={button}
        id={id}
        aria-describedby={`${id}-about`}
        className="mt-0.5"
        checked={on}
        disabled={load.state !== "loaded"}
        aria-disabled={busy}
        onCheckedChange={(next) => {
          if (next) {
            run(async () => change(true));
          } else {
            setAsking(true);
          }
        }}
      />
      {asking ? (
        <ActionDialog
          title="Turn shared chats off?"
          description="Everyone invited to a chat loses it at once, and what they asked for stops. Owners keep their chats. Turning it on again gives people back the chats they were in."
          submit={{ label: "Turn off", busy: "Turning off…" }}
          destructive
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
