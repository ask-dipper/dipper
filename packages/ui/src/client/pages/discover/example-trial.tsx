import { checkValues, type ExampleView, type CheckResult } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { AskOnce } from "./question.tsx";
import { exampleApi } from "./example-api.ts";
import { DependencyHelp } from "./request.tsx";

interface Props {
  example: ExampleView;
  close: () => void;
}

function Check({
  example: { id, version },
  completed,
}: Pick<Props, "example"> & { completed: (v: boolean) => void }) {
  const [result, set] = useState<CheckResult>();
  const action = useAction({ again: true });
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <Button
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            set(undefined);
            try {
              set(await exampleApi.check({ id, version }));
              completed(true);
            } catch (error) {
              reportWrote();
              throw error;
            }
          });
        }}
      >
        {action.busy ? "Checking…" : "Check once"}
      </Button>
      <Problem text={action.problem} />
      {result && (
        <div role="status" className="grid gap-1">
          <strong>{result.triggered ? "Would send now" : "Would stay quiet"}</strong>
          {checkValues(result.row).map(([name, value]) => (
            <p key={name}>
              {name} · {value}
            </p>
          ))}
          <p>No alert was created and no email was sent.</p>
        </div>
      )}
    </div>
  );
}

function Setup({ example, close }: Props) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat) {
    return <p className="text-fg-2">Connect chat to set up this example.</p>;
  }
  const noun = example.category === "Alerts" ? "alert" : "routine";
  return (
    <>
      <Button
        disabled={action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(async () => {
            const current = await exampleApi.get(example.id);
            if (!current.ready || current.version !== example.version) {
              reportWrote();
              return;
            }
            close();
            chat.ask({
              text: `Help me set up my own ${noun} from Discover (${current.id}, version ${String(current.version)}). Show me the proposed ${noun === "alert" ? "condition" : "prompt"} and schedule in plain language. Check what I want to change and ask me to confirm before activating it.`,
            });
          });
        }}
      >
        Set up in chat
      </Button>
      <Problem text={action.problem} />
    </>
  );
}

export function Trial({ example, close }: Props): ReactNode {
  const [trying, show] = useState(false);
  const [complete, mark] = useState(false);
  if (!example.ready) {
    return (
      <section className="grid gap-2">
        <p>Some required data is missing or outside your access.</p>
        <DependencyHelp requirements={example.requirements} />
      </section>
    );
  }
  if (!trying) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Setup example={example} close={close} />
        <Button
          variant="secondary"
          onClick={() => {
            mark(false);
            show(true);
          }}
        >
          Try once
        </Button>
      </div>
    );
  }
  return (
    <section className="grid gap-3 rounded-control border p-4">
      <h2 className="font-semibold">Try with your current data</h2>
      <p>Uses your own access once. Nothing is scheduled or sent.</p>
      <div className="flex flex-wrap items-start gap-2">
        {example.category === "Routines" ? (
          <AskOnce
            label="Run once in chat"
            target={example}
            launch={exampleApi.try}
            close={close}
          />
        ) : (
          <Check example={example} completed={mark} />
        )}
        <Button
          variant="ghost"
          onClick={() => {
            show(false);
          }}
        >
          {complete ? "Done" : "Cancel trial"}
        </Button>
      </div>
    </section>
  );
}
