import type { ExampleView, ExampleCondition } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { reportWrote } from "../../data/change-signal.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";
import { Sharing } from "./sharing.tsx";
import { exampleApi } from "./example-api.ts";
import { Trial } from "./example-trial.tsx";

interface Panel {
  id: string;
  close: () => void;
  children: ReactNode;
}
interface Props {
  example: ExampleView;
  close: () => void;
}
function fields({ measure, period, split }: ExampleCondition): string {
  const by = split === undefined ? "" : ` by ${split}`;
  const when = period ? ` · ${period.dimension}` : "";
  return `${measure}${by}${when}`;
}

function Method({ example }: { example: ExampleView }) {
  const text = example.conditionInWords ?? example.prompt;
  const additional = text !== undefined && text !== example.description;
  return (
    <>
      {additional && (
        <>
          <h2 className="font-semibold">
            {example.category === "Alerts" ? "Condition" : "What it does"}
          </h2>
          <p className="whitespace-pre-wrap">{text}</p>
        </>
      )}
      {example.condition && <p className="text-xs text-fg-2">{fields(example.condition)}</p>}
    </>
  );
}

function Manage({ example, close }: Props) {
  const chat = usePageChat();
  const { id, version, sharing } = example;
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2">
      {chat && (
        <Button
          size="sm"
          variant="ghost"
          data-dipper-launch=""
          onClick={() => {
            close();
            chat.ask({
              text: `Help me customise the Discover example ${id} (version ${String(version)}). Ask about the intended audience and save a new private example. Don’t activate it or include any actual results.`,
            });
          }}
        >
          Customize in chat
        </Button>
      )}
      {sharing && (
        <>
          <Sharing
            target={example}
            current={sharing}
            save={exampleApi.share}
            notes={false}
            description="Share the instructions, sample and suggested schedule. This leaves out live schedules, results, private notes and grants."
          />
          <ConfirmRemove
            variant="ghost"
            name="this example"
            onConfirm={async () => {
              await exampleApi.remove({ id, version });
              reportWrote();
              close();
            }}
          />
        </>
      )}
    </div>
  );
}

function Preview({ example }: { example: ExampleView }) {
  return (
    <>
      <section className="grid gap-1">
        <Method example={example} />
        <p>Suggested schedule · {example.scheduleInWords} (workspace time)</p>
        <p className="text-fg-2">
          {example.audience} · Example only. Set up your own schedule separately.
        </p>
      </section>
      <section className="grid min-w-0 gap-2 rounded-control bg-sunken p-4">
        <h2 className="text-xs font-semibold text-fg-2">Example message · sample data</h2>
        <p className="whitespace-pre-wrap">{example.sample}</p>
      </section>
      {example.requirements.length > 0 && <p>Required data · {example.requirements.join(", ")}</p>}
    </>
  );
}
export function ExampleDetail({ id, close, children }: Panel): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => exampleApi.get(id, signal), [id]),
  );
  if (load.state === "loading") {
    return <p role="status">Checking requirements…</p>;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  const example = load.value;
  return (
    <div key={example.version} className="grid min-w-0 gap-5">
      <Preview example={example} />
      <Trial example={example} close={close} />
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line-faint pt-3">
        {children}
        <Manage example={example} close={close} />
      </div>
    </div>
  );
}
