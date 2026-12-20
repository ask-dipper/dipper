// What a custom app shows in place of its frame when it fails (concept/custom-apps.md): the bird
// on a card in the middle of the canvas, the error as written, a button that copies it, and, where
// the chat is on the page, one that sends it to Dipper to look into. A build that failed and a
// runtime error read the same way; only the heading differs.
import { CheckIcon, CopyIcon, MessageCircleIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Bird } from "../brand/bird.tsx";
import { copy } from "../components/copy.ts";
import { usePageChat } from "../page-chat.ts";

/** Where the app failed: while Dipper built it, or while it ran in the frame. */
type AppErrorKind = "build" | "runtime";

export interface AppErrorProps {
  /** The app's title, for the words sent to Dipper. */
  readonly title: string;
  readonly kind: AppErrorKind;
  /** The error as the bundler or the app reported it. */
  readonly message: string;
  /** Builds or loads the app again. Without it there is no button for that. */
  readonly onRetry?: (() => void) | undefined;
}

const HEADING: Record<AppErrorKind, string> = {
  build: "This app didn’t build",
  runtime: "This app ran into a problem",
};

const WHAT_HAPPENED: Record<AppErrorKind, string> = {
  build: "didn’t build",
  runtime: "stopped with an error",
};

/** The words the chat gets: which app, what went wrong, and the error itself. */
export function errorReport({ title, kind, message }: Omit<AppErrorProps, "onRetry">): string {
  return `The custom app “${title}” ${WHAT_HAPPENED[kind]}. Can you look into it and fix it?\n\n${message}`;
}

type Copied = "idle" | "copied" | "failed";

const COPY_SHOWN = {
  idle: { label: "Copy error", Icon: CopyIcon },
  copied: { label: "Copied", Icon: CheckIcon },
  failed: { label: "Couldn’t copy", Icon: XIcon },
} as const;

/** How long the copy button says what happened, in milliseconds. */
const COPY_SAYS_FOR = 1500;

function CopyError({ text, primary }: { readonly text: string; readonly primary: boolean }) {
  const [state, setState] = useState<Copied>("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = setTimeout(() => {
      setState("idle");
    }, COPY_SAYS_FOR);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);
  const { label, Icon } = COPY_SHOWN[state];
  return (
    <Button
      type="button"
      size="sm"
      variant={primary ? "default" : "outline"}
      aria-live="polite"
      onClick={() => {
        copy(text).then(
          () => {
            setState("copied");
          },
          () => {
            setState("failed");
          },
        );
      }}
    >
      <Icon aria-hidden="true" />
      {label}
    </Button>
  );
}

export function AppError(props: AppErrorProps): ReactNode {
  const { kind, message, onRetry } = props;
  const ask = usePageChat()?.ask;
  return (
    <div
      role="alert"
      data-app-error={kind}
      className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-6"
    >
      <div className="flex w-full max-w-[480px] flex-col items-center gap-4 rounded-card bg-card px-6 pt-7 pb-6 text-center shadow-card">
        <Bird size={48} blinks />
        <div className="flex flex-col gap-1">
          <h2 className="text-[16px] font-semibold tracking-tight">{HEADING[kind]}</h2>
          <p className="text-[13px] text-fg-2">
            {ask === undefined
              ? "Copy the error to share it with whoever looks after this app."
              : "Send the error to Dipper to look into, or copy it to share."}
          </p>
        </div>
        <pre className="max-h-48 w-full overflow-auto rounded-control bg-sunken px-3 py-2.5 text-left font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap text-foreground">
          {message}
        </pre>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {ask === undefined ? null : (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                ask({ text: errorReport(props) });
              }}
            >
              <MessageCircleIcon aria-hidden="true" />
              Send to Dipper
            </Button>
          )}
          <CopyError text={message} primary={ask === undefined} />
          {onRetry === undefined ? null : (
            <Button type="button" size="sm" variant="ghost" className="text-fg-2" onClick={onRetry}>
              <RotateCwIcon aria-hidden="true" />
              {kind === "build" ? "Try again" : "Reload app"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
