import type { QuestionView, Launch, Versioned } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { useCurrent } from "../../data/current.ts";
import { objectPath } from "../../context/notes-api.ts";
import { QuestionForm } from "./question-form.tsx";
import { questionApi } from "./question-api.ts";
import { DependencyHelp } from "./request.tsx";
import { Sharing } from "./sharing.tsx";

export function AskOnce({
  label,
  target,
  launch,
  close,
}: {
  label: string;
  target: Versioned;
  launch: (selection: Versioned) => Promise<Launch>;
  close: () => void;
}): ReactNode {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (!chat) {
    return <p className="text-sm text-fg-2">Chat isn’t connected in this workspace.</p>;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        disabled={action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(async () => {
            const { id, version, text } = await launch({
              id: target.id,
              version: target.version,
            }).catch((error: unknown) => {
              reportWrote();
              throw error;
            });
            close();
            chat.ask({ text, preview: { id, version } });
          });
        }}
      >
        {label}
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}
function QuestionControls({ data, close }: { data: QuestionView; close: () => void }) {
  const [edit, set] = useState(false);
  if (!data.sharing) {
    return null;
  }
  if (edit) {
    return (
      <QuestionForm
        question={data}
        close={() => {
          set(false);
        }}
      />
    );
  }
  return (
    <>
      <p className="w-full text-sm text-fg-2">Intended audience · {data.intendedAudience}</p>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          set(true);
        }}
      >
        Edit question
      </Button>
      <Sharing
        current={data.sharing}
        target={data}
        save={questionApi.share}
        description={data.text}
      />
      <ConfirmRemove
        name="this question"
        onConfirm={async () => {
          await questionApi.remove({ id: data.id, version: data.version });
          reportWrote();
          close();
        }}
      />
    </>
  );
}
interface PanelProps {
  id: string;
  title: string;
  close: () => void;
  children: ReactNode;
}
export function QuestionPanel({ id, title, close, children }: PanelProps): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => questionApi.get(id, signal), [id]),
  );
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Checking data…</p>;
  }
  const data = load.value;
  return (
    <>
      <div className="grid min-w-0 gap-1">
        {title !== data.text && <p className="whitespace-pre-wrap">{data.text}</p>}
        <p className="mt-2 text-fg-2">{data.audience} · Runs with your access</p>
      </div>
      <div className="grid gap-2">
        <h2 className="font-semibold">Required data</h2>
        {data.requirements.length > 0 && (
          <p className="text-fg-2">{data.requirements.join(", ")}</p>
        )}
        {data.ready ? (
          <AskOnce label="Ask in chat" close={close} target={data} launch={questionApi.ask} />
        ) : (
          <>
            <p>
              The data is missing or you don’t have access. Ask a developer to check before sending.
            </p>
            <DependencyHelp requirements={data.missing} />
          </>
        )}
      </div>
      {data.sample !== undefined && (
        <div className="grid gap-2 rounded-control bg-sunken p-4">
          <h2 className="font-semibold">Example answer · sample data</h2>
          <p>{data.sample}</p>
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-line-faint pt-3">
        {children}
        {data.sample === undefined && (
          <Button size="sm" variant="ghost" asChild>
            <Link href={objectPath(id)}>Context and references</Link>
          </Button>
        )}
        <QuestionControls key={data.version} data={data} close={close} />
      </div>
    </>
  );
}
