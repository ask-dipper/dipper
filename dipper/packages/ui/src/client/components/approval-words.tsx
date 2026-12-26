// What a person reads before they allow a change, the same in chat, the Inbox and dialogs
// (concept/commands.md, "The in-app agent asks before a write"): a fast AI model's short account of
// it, or what it does in Dipper's own words when there is none. Everything else, down to the exact
// call, is under Details, closed until someone asks.
import { SparklesIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { More } from "./more.tsx";

/** The call as it will run. */
function Call({ text }: { readonly text: string }): ReactNode {
  return (
    <pre className="max-h-60 overflow-auto rounded-control bg-sunken px-3 py-2 font-mono text-caption wrap-anywhere whitespace-pre-wrap text-fg-2">
      {text}
    </pre>
  );
}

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
      <Call text={text} />
    </More>
  );
}

/** One change of several: what it is, then what it does on the lines below. */
function Change({ text }: { readonly text: string }): ReactNode {
  const [what, ...does] = text.split("\n");
  return (
    <li className="flex min-w-0 flex-col">
      <span className="font-medium text-foreground">{what}</span>
      {does.length === 0 ? null : <span className="whitespace-pre-line">{does.join("\n")}</span>}
    </li>
  );
}

/** Dipper's own words. Lines that start with a dash are changes, each a point of a list. */
function Effect({ text }: { readonly text: string }): ReactNode {
  return (
    <div className="flex max-w-prose min-w-0 flex-col gap-2 text-label wrap-anywhere text-fg-2">
      {text.split("\n\n").map((part, index) =>
        part.startsWith("- ") ? (
          <ul key={index} className="flex flex-col gap-2">
            {part
              .slice(2)
              .split("\n- ")
              .map((change, at) => (
                <Change key={at} text={change} />
              ))}
          </ul>
        ) : (
          <p key={index} className="whitespace-pre-line">
            {part}
          </p>
        ),
      )}
    </div>
  );
}

/** How long the summary's place stays while nothing comes, a little past the server's own limit. */
const PATIENCE_MS = 10_000;

/** Whether a summary is still on its way. */
function useWaiting(summary: string | null | undefined): boolean {
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => {
      setPatient(false);
    }, PATIENCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return summary === null && patient;
}

/** Holds the summary's place, so the buttons stay where they are as it arrives. */
function SummaryPlace(): ReactNode {
  return (
    <span role="status" aria-label="Writing a summary" className="flex flex-col gap-2.5 py-1">
      <span className="h-3 w-full animate-pulse rounded-chip bg-border motion-reduce:animate-none" />
      <span className="h-3 w-3/5 animate-pulse rounded-chip bg-border motion-reduce:animate-none" />
    </span>
  );
}

/** Who wrote the words above it. */
function ByAi(): ReactNode {
  return (
    <span className="flex shrink-0 items-center gap-1 text-caption text-fg-3">
      <SparklesIcon aria-hidden="true" className="size-3 shrink-0" />
      Summary by AI
    </span>
  );
}

interface ApprovalWordsProps {
  /** Null while it is written, and left out when there is none. */
  readonly summary?: string | null | undefined;
  readonly effect: string;
  readonly details?: string | undefined;
}

/** What the card keeps closed: Dipper's own words where a summary stands for them, and the call. */
function Rest({
  effect,
  details,
  byAi,
}: {
  readonly effect: string;
  readonly details: string;
  readonly byAi: boolean;
}): ReactNode {
  return effect === "" && details === "" ? null : (
    <More label="Details" aside={byAi ? <ByAi /> : null}>
      <div className="flex min-w-0 flex-col gap-3">
        {effect === "" ? null : <Effect text={effect} />}
        {details === "" ? null : <Call text={details} />}
      </div>
    </More>
  );
}

export function ApprovalWords({ summary, effect, details = "" }: ApprovalWordsProps): ReactNode {
  const waiting = useWaiting(summary);
  const byAi = waiting || typeof summary === "string";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {waiting ? <SummaryPlace /> : null}
      {typeof summary === "string" ? (
        <p className="max-w-prose text-body wrap-anywhere">{summary}</p>
      ) : null}
      {byAi || effect === "" ? null : (
        <div className="max-h-60 overflow-y-auto">
          <Effect text={effect} />
        </div>
      )}
      <Rest effect={byAi ? effect : ""} details={details} byAi={byAi} />
    </div>
  );
}
