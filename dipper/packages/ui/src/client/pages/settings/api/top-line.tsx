// One line over the page while chat can't answer: what to do next, with the page's main button.
import type { UsageStatus } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { useAction } from "../../../data/action.ts";
import { Problem } from "../../../states/problem.tsx";
import { nextStep, type NextStep } from "./next-step.ts";
import { keyForm, picker } from "./opened.ts";
import { focusModel, focusWorkspaceLimit, NEXT_STEP_ID, type AiProps } from "./page-state.ts";

export interface TopLineProps extends AiProps {
  /** The month's spend and limits, once they are read. */
  readonly usage: UsageStatus | undefined;
}

export function TopLine({ usage, ...props }: TopLineProps): ReactNode {
  const { settings, opened } = props;
  const step = nextStep(settings, usage);
  if (step === undefined) {
    return settings.canSaveKeys ? null : (
      <div className="rounded-card bg-info-bg px-5 py-3">
        <CannotSave />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-info-bg px-5 py-3">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
        <p role="status" className="text-[13.5px] text-pretty">
          {step.text}
        </p>
        {settings.canSaveKeys ? null : <CannotSave />}
      </div>
      <Action {...props} step={step} quiet={opened.id !== undefined} />
    </div>
  );
}

/** Why no key can be entered, said once for the whole page. */
function CannotSave(): ReactNode {
  return (
    <p className="text-[13px] text-pretty text-fg-2">
      Keys can’t be entered here: this Dipper has no sign-in or no data folder, or you aren’t signed
      in. Whoever hosts Dipper can set them on the server.
    </p>
  );
}

function labelOf(step: Exclude<NextStep, { kind: "ask" }>): string {
  if (step.kind === "turn_on" || step.kind === "back_on") {
    return "Turn on chat";
  }
  if (step.kind === "choose") {
    return "Choose a model";
  }
  if (step.kind === "limit") {
    return "Change the limit";
  }
  if (step.kind === "own_key") {
    return "Use your own key";
  }
  const { name, key } = step.provider;
  return key.source === "unreadable" ? `Enter ${name} key` : `Add ${name} key`;
}

interface ActionProps extends AiProps {
  readonly step: NextStep;
  /** Something else on the page is open and has the main button. */
  readonly quiet: boolean;
}

function Action({ api, settings, opened, keep, toast, step, quiet }: ActionProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  const [pressed, setPressed] = useState(false);
  if (step.kind === "ask") {
    return null;
  }
  const label = labelOf(step);
  const turnOn = (): void => {
    setPressed(true);
    run(async () => {
      const change =
        step.kind === "back_on"
          ? { enabled: true }
          : { regular: { model: settings.regular.model } };
      const after = await api.setAiModels(change);
      keep(after);
      // Turned on again, it can still wait for a key, which this line then asks for.
      if (after.chat === "on") {
        toast("Chat is on.", { success: true });
      }
      // This line goes away, so the focus moves to the model that now answers.
      focusModel("regular");
    });
  };
  return (
    <>
      <Button
        id={NEXT_STEP_ID}
        size="sm"
        variant={quiet ? "outline" : "default"}
        aria-disabled={busy}
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (step.kind === "key" || step.kind === "own_key") {
            opened.open(keyForm(step.provider.id));
          } else if (step.kind === "choose") {
            // The list opens at the model's button, which can be below the window.
            focusModel("regular");
            opened.open(picker("regular"));
          } else if (step.kind === "limit") {
            focusWorkspaceLimit();
          } else {
            turnOn();
          }
        }}
      >
        {busy && pressed ? "Turning on…" : label}
      </Button>
      <Problem text={problem} className="basis-full" />
    </>
  );
}
