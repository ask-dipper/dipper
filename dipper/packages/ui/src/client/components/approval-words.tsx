// What a person reads before they allow a change, the same in chat, the Inbox and dialogs
// (concept/commands.md, "The in-app agent asks before a write"): a fast AI model's short account of
// it, what it does in Dipper's own words, and the exact call under Details. Only Dipper's words are
// always there, so whoever asks can answer without waiting for the AI model.
import { SparklesIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { More } from "./more.tsx";

/** The call as it will run, closed until someone asks. */
export function ApprovalDetails({
  text,
  startsOpen = false,
}: {
  readonly text: string;
  readonly startsOpen?: boolean;
}): ReactNode {
  return (
    <More label="Details" startsOpen={startsOpen}>
      <pre className="max-h-60 overflow-auto rounded-control border bg-sunken px-3 py-2 font-mono text-caption wrap-anywhere whitespace-pre-wrap text-foreground">
        {text}
      </pre>
    </More>
  );
}

/** How long the summary's place stays while nothing comes, a little past the server's own limit. */
const PATIENCE_MS = 10_000;

/** Holds the summary's place, so the buttons stay where they are as it arrives. */
function SummaryPlace(): ReactNode {
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => {
      setWaiting(false);
    }, PATIENCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return waiting ? (
    <SummaryBox>
      <span role="status" aria-label="Writing a summary" className="flex flex-col gap-2 py-1">
        <span className="h-3 w-full animate-pulse rounded-chip bg-border motion-reduce:animate-none" />
        <span className="h-3 w-3/5 animate-pulse rounded-chip bg-border motion-reduce:animate-none" />
      </span>
    </SummaryBox>
  ) : null;
}

function SummaryBox({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-control bg-sunken px-3 py-2">
      <p className="flex items-center gap-1 text-caption text-fg-3">
        <SparklesIcon aria-hidden="true" className="size-3 shrink-0" />
        Summary by AI
      </p>
      {children}
    </div>
  );
}

interface ApprovalWordsProps {
  /** Null while it is written, and left out when there is none. */
  readonly summary?: string | null | undefined;
  readonly effect: string;
  readonly details?: string | undefined;
}

export function ApprovalWords({ summary, effect, details = "" }: ApprovalWordsProps): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {summary === null ? <SummaryPlace /> : null}
      {typeof summary === "string" ? (
        <SummaryBox>
          <p className="text-body wrap-anywhere">{summary}</p>
        </SummaryBox>
      ) : null}
      {effect === "" ? null : (
        <p className="max-h-60 overflow-y-auto text-label wrap-anywhere whitespace-pre-line text-fg-2">
          {effect}
        </p>
      )}
      {details === "" ? null : <ApprovalDetails text={details} />}
    </div>
  );
}
