// The pieces of a conversation as the chat draws them: the
// person's bubbles, the agent's answers in Markdown, one line for the commands it runs, and a line
// for what went wrong.
import { Link } from "../navigation/router.tsx";
import { counted } from "../data/format.ts";
import { useChatCatalog } from "./chat-catalog.ts";
import { MENTION_TAGS, type FunctionResult } from "@dipper/core/browser";
import {
  ChevronRightIcon,
  CircleAlertIcon,
  RotateCwIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react";
import { Fragment, lazy, Suspense, useState, type ReactNode } from "react";
import { onDemand } from "../states/on-demand.ts";
import { ShimmeringText } from "./shimmering-text.tsx";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Bird } from "../brand/bird.tsx";
import { AltText } from "../components/alt-text.tsx";

import { AnswerMention, MentionTag } from "./mention-tag.tsx";
import { loadAnswerParser, tagged, untagged } from "./answer-tags.ts";
import { MetricTag } from "./metric-tag.tsx";
import { NumberTag } from "./number-tag.tsx";
import { AnswerPlaceProvider, ComponentPointer } from "./point.tsx";
import type { Step } from "./rows.ts";
import { skillRun, skillTitle } from "./skills.ts";
import { activityLines } from "./steps.ts";
import { useLevel } from "../wording/level.tsx";
import { BarChip, ErrorChip, NodeChip } from "./selection-chip.tsx";
import { FileChip } from "./attachments.tsx";
import type {
  BarSelection,
  ContextRead,
  CustomAppError,
  DriverNodeSelection,
  FileRef,
  Script,
} from "@dipper/agent/browser";

const FunctionCard = lazy(async () => ({
  default: (await import("./function-card.tsx")).FunctionCard,
}));
const ContextCard = lazy(async () => ({
  default: (await import("./context-card.tsx")).ContextCard,
}));
const ScriptCard = lazy(async () => ({ default: (await import("./script.tsx")).ScriptCard }));

const ANSWER_TEXT = "text-body leading-relaxed wrap-anywhere text-foreground";

interface MarkdownProps {
  readonly text: string;
  readonly streaming?: boolean;
}

/** Plain text shown while the Markdown renderer loads. */
function PendingAnswer({ text }: MarkdownProps): ReactNode {
  return <p className={cn(ANSWER_TEXT, "whitespace-pre-wrap")}>{untagged(text)}</p>;
}

interface PersonBubbleProps {
  readonly children: string;
  /** Where the message's images are drawn from: this page, or Dipper's own server. */
  readonly images?: readonly string[] | undefined;
  /** The message's CSV files, by name and size. */
  readonly files?: readonly FileRef[] | undefined;
  readonly bar?: BarSelection | undefined;
  readonly node?: DriverNodeSelection | undefined;
  readonly appError?: CustomAppError | undefined;
  /** Who wrote it, in a shared chat. */
  readonly author?: ReactNode;
  /** Whether someone else wrote it. */
  readonly theirs?: boolean;
  /** When the agent gets to a message that waits, unless it reads it after this step. */
  readonly waits?: string | undefined;
  /**
   * Takes back a message sent while the agent works. A message with one waits for the agent to
   * read it, and is drawn faded with a note that says so.
   */
  readonly onRemove?: (() => void) | undefined;
}

function SentImage({ src, index }: { readonly src: string; readonly index: number }): ReactNode {
  return (
    <img
      src={src}
      alt={`Image ${String(index + 1)}`}
      className="max-h-48 max-w-full rounded-card border object-contain"
    />
  );
}

/** A message's images, above its words. */
function SentImages({ images }: { readonly images: readonly string[] }): ReactNode {
  return (
    <ul aria-label="Images" className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {images.map((src, index) => (
        // The same image may be sent twice in one message, so its place tells them apart.
        <li key={`${String(index)} ${src.slice(-32)}`} className="max-w-full">
          <SentImage src={src} index={index} />
        </li>
      ))}
    </ul>
  );
}

/** A message's CSV files, above its words. */
function SentFiles({ files }: { readonly files: readonly FileRef[] }): ReactNode {
  return (
    <ul aria-label="Files" className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {files.map((file, index) => (
        // The same file may be sent twice in one message, so its place tells them apart.
        <li key={`${String(index)} ${file.name}`} className="max-w-full">
          <FileChip name={file.name} bytes={file.bytes} />
        </li>
      ))}
    </ul>
  );
}

/**
 * A screenshot the agent took of an app or a component (concept/chat.md#screenshots): the same
 * picture its AI model looked at. It opens full size in a new tab.
 */
export function AgentScreenshot({ src }: { readonly src: string }): ReactNode {
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <a href={src} target="_blank" rel="noreferrer" className="block max-w-full">
        <img
          src={src}
          alt="Screenshot the agent took"
          className="max-h-80 max-w-full rounded-card border object-contain object-left-top"
        />
      </a>
      <figcaption className="text-caption text-fg-3">What the agent looked at</figcaption>
    </figure>
  );
}

interface WordsProps {
  readonly children: string;
  readonly theirs: boolean;
}

type BubbleParts = Omit<PersonBubbleProps, "author" | "waits" | "onRemove">;

/** What the message holds, over its words. */
function BubbleParts(props: BubbleParts): ReactNode {
  const { children, images = [], files = [], bar, node, appError, theirs = false } = props;
  return (
    <>
      {images.length === 0 ? null : <SentImages images={images} />}
      {files.length === 0 ? null : <SentFiles files={files} />}
      {bar === undefined ? null : <BarChip bar={bar} />}
      {node === undefined ? null : <NodeChip node={node} />}
      {appError === undefined ? null : <ErrorChip error={appError} />}
      {children === "" ? null : <PersonWords theirs={theirs}>{children}</PersonWords>}
    </>
  );
}

export function PersonBubble(props: PersonBubbleProps): ReactNode {
  const { author, waits, onRemove, ...parts } = props;
  const waiting = onRemove !== undefined || waits !== undefined;
  return (
    <div className="flex min-w-0 flex-col items-end gap-1.5">
      {author}
      <div
        className={cn("flex w-full min-w-0 flex-col items-end gap-1.5", waiting && "opacity-60")}
      >
        <BubbleParts {...parts} />
      </div>
      {waiting ? <WaitingNote waits={waits} onRemove={onRemove} /> : null}
    </div>
  );
}

/** Under a message the agent hasn't read yet: when it will, and a way to take it back. */
function WaitingNote({
  waits = "Reads after this step",
  onRemove,
}: Pick<PersonBubbleProps, "waits" | "onRemove">): ReactNode {
  return (
    <p className="flex items-center gap-1.5 text-caption text-fg-3">
      <span>{waits}</span>
      {onRemove === undefined ? null : (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onRemove}
            className="rounded-chip text-fg-2 underline-offset-2 hover:text-foreground hover:underline"
          >
            Remove
          </button>
        </>
      )}
    </p>
  );
}

/**
 * A message that runs a skill shows the skill by its title, with the answers under it. The /name
 * stays in the message, which is what runs it.
 */
function PersonWords({ children, theirs }: WordsProps): ReactNode {
  const run = skillRun(children, useChatCatalog().skills);
  if (run === undefined) {
    return <PersonText theirs={theirs}>{children}</PersonText>;
  }
  return (
    <div className="flex w-full min-w-0 flex-col items-end gap-1.5">
      <span
        title={`/${run.name}`}
        className={cn(
          "flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-label font-medium text-foreground",
          theirs ? "bg-selected" : "bg-bubble",
        )}
      >
        <SparklesIcon aria-hidden className="size-3.5 shrink-0 text-fg-3" />
        <span className="min-w-0 wrap-anywhere">{skillTitle(run.name)}</span>
      </span>
      {run.rest === "" ? null : <PersonText theirs={theirs}>{run.rest}</PersonText>}
    </div>
  );
}

function PersonText({ children, theirs }: WordsProps): ReactNode {
  // split puts each tag's words, kind, and what it names between the text around it.
  const parts = children.split(MENTION_TAGS);
  // The bubble sits straight in PersonBubble's column: its widest is a share of the chat's width.
  // Inside a wrapper as wide as its own words, that share would wrap every message's last words.
  return (
    <p
      className={cn(
        "max-w-[min(85%,36rem)] rounded-card rounded-br-md px-4 py-2.5 text-body wrap-anywhere whitespace-pre-wrap text-foreground",
        theirs ? "bg-selected" : "bg-bubble",
      )}
    >
      {parts.map((part, index) => {
        const key = `${String(index)} ${part}`;
        if (index % 4 === 0) {
          return <Fragment key={key}>{part}</Fragment>;
        }
        return index % 4 === 1 ? (
          <MentionTag
            key={key}
            words={part}
            kind={parts[index + 1] ?? ""}
            named={parts[index + 2] ?? ""}
          />
        ) : null;
      })}
    </p>
  );
}

/** A speech-bubble tail from the newest answer down to the bird's beak. */
function Tail(): ReactNode {
  return (
    <svg
      width="32"
      height="22"
      viewBox="0 0 32 22"
      aria-hidden
      className="absolute top-full left-[50px] overflow-visible"
    >
      {/* The fill starts above the bubble's edge to hide its border where the tail joins. */}
      <path d="M8,-2 L30,-2 L30,0 C24,10 14,18 0,22 C7,16 10,9 8,0 Z" fill="var(--card)" />
      <path
        d="M30,0 C24,10 14,18 0,22 C7,16 10,9 8,0"
        fill="none"
        stroke="var(--border)"
        strokeWidth="1"
      />
    </svg>
  );
}

/** The elements an answer may hold beyond Markdown's, each with what it names. */
const ALLOWED_TAGS = {
  metric: ["member"],
  pointer: ["to", "n"],
  quoted: ["at", "says"],
  mention: ["to"],
};

/** Their words are text, not Markdown. */
const LITERAL_TAGS = ["metric", "pointer", "quoted", "mention"];

/** A picture's other sources, which name image addresses too, are left out. */
const Nothing = (): ReactNode => null;

const COMPONENTS = {
  img: AltText,
  source: Nothing,
  metric: MetricTag,
  pointer: ComponentPointer,
  quoted: NumberTag,
  mention: AnswerMention,
};

// Answers and notes share the same safe links and metric cards. Load the renderer
// and parser together on first use so even the first render leaves code spans alone.
const { View: AnswerMarkdown } = onDemand(async () => {
  const [{ Streamdown }] = await Promise.all([import("streamdown"), loadAnswerParser()]);
  return function AnswerText({ text, streaming = false }: MarkdownProps): ReactNode {
    return (
      <Streamdown
        mode={streaming ? "streaming" : "static"}
        controls={false}
        components={COMPONENTS}
        allowedTags={ALLOWED_TAGS}
        literalTagContent={LITERAL_TAGS}
        className={cn(
          ANSWER_TEXT,
          "[&_a]:underline [&_li]:ml-4 [&_ol]:list-decimal [&_p+p]:mt-2 [&_pre]:wrap-normal [&_strong]:font-semibold [&_table]:wrap-normal [&_ul]:list-disc",
        )}
      >
        {tagged(text)}
      </Streamdown>
    );
  };
}, PendingAnswer);

interface AnswerProps {
  readonly text: string;
  /** The newest answer speaks from the bird's beak. */
  readonly newest?: boolean;
  /** Still arriving, so half-finished Markdown is drawn as it will end. */
  readonly streaming?: boolean;
  /** Its place among the answers of the newest reply, when it is one of them (rows.ts). */
  readonly place?: number | undefined;
}

/** The agent's answer, in Markdown. */
export function AgentAnswer({
  text,
  newest = false,
  streaming = false,
  place,
}: AnswerProps): ReactNode {
  return (
    // At most 48rem wide, so its lines stay easy to read in the chat as a full page.
    <div className="flex min-w-0 max-w-3xl flex-col">
      <article className="relative min-w-0 rounded-card bg-card p-4 shadow-card">
        <AnswerPlaceProvider value={place}>
          <AnswerMarkdown text={text} streaming={streaming} />
        </AnswerPlaceProvider>
        {newest ? <Tail /> : null}
      </article>
      {/* The bird's beak tip meets the tail's tip. */}
      {newest ? <Bird size={48} blinks className="-mt-0.5 ml-1.5" /> : null}
    </div>
  );
}

/** The one line while the agent works, such as "Querying the data…". The bird dips beside it. */
export function ProgressLine({ text }: { readonly text: string }): ReactNode {
  return (
    <div className="flex min-w-0 items-center gap-2.5" role="status" aria-live="polite">
      <Bird size={32} title="Dipper is working" working />
      <ShimmeringText text={text} className="min-w-0 flex-1 text-body italic" />
    </div>
  );
}

/**
 * Dipper's own line, such as "Check of dbt model orders failed." when a run the agent started
 * ended (concept/chat.md#a-followed-run). It is Dipper's, never the person's, so it sits on the
 * agent's side, small and still.
 */
export function DipperLine({
  text,
  inbox,
  analysis,
}: {
  readonly text: string;
  readonly analysis?: FunctionResult | undefined;
  readonly inbox?: string | undefined;
}): ReactNode {
  return (
    <div className="flex min-w-0 items-start gap-2.5 text-label text-fg-2">
      <Bird size={24} title="Dipper" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="wrap-anywhere whitespace-pre-wrap">
          {text}
          {inbox !== undefined ? (
            <Link className="ml-2 text-brand-strong hover:underline" href={`/inbox/${inbox}`}>
              View in Inbox
            </Link>
          ) : null}
        </p>
        {analysis === undefined ? null : (
          <Suspense fallback={null}>
            <FunctionCard result={analysis} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

/** The commands a finished answer ran, folded into one line that opens to list them. */
interface ActivityProps {
  readonly steps: readonly Step[];
  /** What the functions among the steps found. */
  readonly analyses?: readonly FunctionResult[];
  /** How many more a script found, whose cards were left out. */
  readonly analysesLeftOut?: number;
  /** The code runs among the steps, with their scripts. */
  readonly scripts?: readonly Script[];
  /** What people wrote that the agent read. */
  readonly contexts?: readonly ContextRead[];
}

/** What the steps read and found, each on a card: what people wrote, functions, then code runs. */
function ActivityCards({
  analyses,
  analysesLeftOut,
  scripts,
  contexts,
}: Required<Omit<ActivityProps, "steps">>): ReactNode {
  return (
    <>
      {contexts.map((context, index) => (
        <Suspense key={`${String(index)} ${context.text}`} fallback={null}>
          <ContextCard context={context} />
        </Suspense>
      ))}
      {analyses.map((analysis, index) => (
        <Suspense
          key={`${String(index)} ${analysis.function} ${String(analysis.ms)}`}
          fallback={null}
        >
          <FunctionCard result={analysis} />
        </Suspense>
      ))}
      {analysesLeftOut === 0 ? null : (
        <p className="text-caption text-fg-2">
          {counted(analysesLeftOut, "more result")} from the script{" "}
          {analysesLeftOut === 1 ? "isn’t" : "aren’t"} shown.
        </p>
      )}
      {scripts.map((script) => (
        <Suspense key={`${String(script.result.ms)} ${script.code}`} fallback={null}>
          <ScriptCard script={script} />
        </Suspense>
      ))}
    </>
  );
}

const UNASKED = "Ran without asking";

/** Marks a change Dipper ran without asking first. */
function Unasked(): ReactNode {
  return (
    <span title={UNASKED} className="inline-flex shrink-0 text-brand">
      <ZapIcon aria-hidden className="size-3" fill="currentColor" />
      <span className="sr-only">{UNASKED}</span>
    </span>
  );
}

export function ActivityLine({
  steps,
  analyses = [],
  analysesLeftOut = 0,
  scripts = [],
  contexts = [],
}: ActivityProps): ReactNode {
  const [open, setOpen] = useState(false);
  const level = useLevel();
  const unasked = steps.flatMap((step) => (step.unasked === undefined ? [] : [step.unasked]));
  return (
    <div
      className={cn(
        "flex min-w-0 max-w-full flex-col gap-1",
        open && analyses.length + scripts.length + contexts.length > 0 ? "" : "self-start",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex max-w-full items-center gap-1 self-start text-caption text-fg-3 hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
        View activity · {counted(steps.length, "step")}
        {unasked.length > 0 ? <Unasked /> : null}
      </button>
      {open ? (
        <>
          <ul className="ml-5 flex min-w-0 flex-col gap-0.5 text-caption wrap-anywhere text-fg-2">
            {activityLines(steps, level).map((text) => (
              <li key={text}>{text}</li>
            ))}
            {unasked.map((text) => (
              <li key={text} className="flex items-baseline gap-1">
                <ZapIcon aria-hidden className="size-3 shrink-0 self-center text-brand" />
                {text}
              </li>
            ))}
          </ul>
          <ActivityCards
            analyses={analyses}
            analysesLeftOut={analysesLeftOut}
            scripts={scripts}
            contexts={contexts}
          />
        </>
      ) : null}
    </div>
  );
}

interface ProblemProps {
  readonly message: string;
  /** Sends the person's last message again. */
  readonly onRetry?: (() => void) | undefined;
}

export function ProblemLine({ message, onRetry }: ProblemProps): ReactNode {
  return (
    <div
      role="alert"
      className="flex min-w-0 items-start gap-2 rounded-control bg-bad-bg px-3 py-2.5 text-body text-bad"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1 wrap-anywhere">{message}</p>
      {onRetry === undefined ? null : (
        <Button variant="ghost" size="xs" onClick={onRetry} className="shrink-0 text-bad">
          <RotateCwIcon /> Try again
        </Button>
      )}
    </div>
  );
}
