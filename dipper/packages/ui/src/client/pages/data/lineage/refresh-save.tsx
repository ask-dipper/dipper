// Saving the rule a preview showed. It says what saving does before the button, and what it did after.
import type { RefreshApplied, RefreshPreview } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { settle, type Load } from "../../../data/load.ts";

export const savedWords = ({ name, after, changed }: RefreshApplied): string =>
  changed
    ? `Saved. ${name} is now: ${after}. The next project run goes by it.`
    : `The running stack holds ${name} to this rule.`;

function saveLabel({ changes, setting }: RefreshPreview): string {
  if (!changes) {
    return "Apply it again";
  }
  return setting.yaml === undefined ? "Return to Automatic" : "Save this rule";
}

export function SaveRule({
  preview,
  isHeld,
  save,
  saved,
}: {
  readonly preview: RefreshPreview;
  /** Whether the running stack has the rule client.yaml has now. */
  readonly isHeld: boolean;
  readonly save: () => Promise<RefreshApplied>;
  readonly saved: (applied: RefreshApplied) => void;
}): ReactNode {
  const [asked, setAsked] = useState<Load<RefreshApplied>>();
  const { ok, changes, activation, setting } = preview;
  if (!ok || (!changes && isHeld)) {
    return null;
  }
  if (!activation.available) {
    return <p className="mt-4 text-caption text-fg-2">{activation.reason}</p>;
  }
  const isAutomatic = setting.yaml === undefined;
  const isSending = asked?.state === "loading";
  const send = async () => {
    setAsked({ state: "loading" });
    const answer = await settle(save());
    setAsked(answer);
    if (answer.state === "loaded") {
      saved(answer.value);
    }
  };
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-line-faint pt-3">
      <p className="text-caption text-fg-2">
        Saving writes this to client.yaml as you, and Dagster reads that file again. It starts no
        build{isAutomatic ? ": the next project run builds what waited" : ""}.
      </p>
      <Button
        type="button"
        size="sm"
        className="self-start"
        disabled={isSending}
        onClick={() => {
          void send();
        }}
      >
        {isSending ? "Saving…" : saveLabel(preview)}
      </Button>
      {asked?.state === "failed" ? (
        <p role="alert" className="text-caption text-bad">
          {asked.message}
        </p>
      ) : null}
    </div>
  );
}
