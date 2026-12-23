// One line over the page while chat can't answer: what to do next, with the page's main button.
import { useState, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { useAction } from "../../../data/action.ts";
import { Problem } from "../../../states/problem.tsx";
import { nextStep, type NextStep } from "./next-step.ts";
import { keyForm } from "./opened.ts";
import type { AiProps } from "./page-state.ts";

export function TopLine(props: AiProps): ReactNode {
  const { settings, opened } = props;
  const step = nextStep(settings);
  if (step === undefined) {
    return settings.canSaveKeys ? null : <CannotSave />;
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-info-bg px-5 py-3">
        <p role="status" className="min-w-0 flex-1 basis-72 text-[13.5px] text-pretty">
          {step.text}
        </p>
        <Action {...props} step={step} quiet={opened.id !== undefined} />
      </div>
      {settings.canSaveKeys ? null : <CannotSave />}
    </>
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
  if (step.kind === "turn_on") {
    return "Turn on chat";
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
  const key = step.kind === "key";
  const label = labelOf(step);
  return (
    <>
      <Button
        size="sm"
        variant={quiet ? "outline" : "default"}
        disabled={busy}
        onClick={() => {
          if (key) {
            opened.open(keyForm(step.provider.id));
            return;
          }
          setPressed(true);
          run(async () => {
            keep(await api.setAiModels({ regular: { model: settings.regular.model } }));
            toast("Chat is on.", { success: true });
          });
        }}
      >
        {busy && pressed ? "Turning on…" : label}
      </Button>
      <Problem text={problem} className="basis-full" />
    </>
  );
}
