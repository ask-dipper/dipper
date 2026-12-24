// A request Dipper attaches to a message: commands to allow, or a line of investigation to pick.
// The person sees each command in Dipper's own words, can open what it sends, and can leave some
// out. Commands always run as the person who allows them.
import { CheckIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { PEOPLE } from "./data.ts";
import { nameOf, timeText } from "./parts.tsx";
import type {
  AttachedCommand,
  Author,
  Choice,
  Inbox,
  Outcome,
  PersonId,
  Request,
} from "./model.ts";

export type OnAnswer = (answer: Parameters<Inbox["answer"]>[1]) => void;

/** The command as it runs, folded away until someone wants to read it. */
export function CommandLine({
  command,
  picked,
  wide,
  onPick,
}: {
  readonly command: AttachedCommand;
  readonly wide: boolean;
  readonly picked: boolean;
  /** Left out where there is only one command, which the buttons already allow or refuse. */
  readonly onPick: ((picked: boolean) => void) | undefined;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <li className={cn("flex min-w-0 flex-col gap-2", wide ? "py-2" : "py-2.5")}>
      <div className="flex min-w-0 items-start gap-2.5">
        {onPick === undefined ? null : (
          <Checkbox
            aria-label={command.does}
            checked={picked}
            onCheckedChange={(checked) => {
              onPick(checked === true);
            }}
            className="mt-0.5"
          />
        )}
        <div
          className={cn(
            "flex min-w-0 flex-1",
            wide ? "items-center justify-between gap-4" : "flex-col items-start gap-0.5",
          )}
        >
          <span className={cn("text-[13.5px] wrap-anywhere", !picked && "text-fg-3 line-through")}>
            {command.does}
          </span>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className="flex shrink-0 items-center gap-1 rounded-sm text-[12.5px] text-fg-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
            />
            Details
          </button>
        </div>
      </div>
      {command.also === undefined ? null : (
        <p className="text-[13.5px] font-medium">{command.also}</p>
      )}
      {open ? (
        <pre className="overflow-x-auto rounded-control bg-sunken px-3 py-2 font-mono text-[12px] whitespace-pre-wrap">
          {`${command.name}\n`}
          {JSON.stringify(command.input, null, 2)}
        </pre>
      ) : null}
    </li>
  );
}

function Commands({
  request,
  commands,
  from,
  quiet,
  wide,
  onAnswer,
}: {
  readonly request: Request;
  readonly commands: readonly AttachedCommand[];
  readonly from: Author;
  readonly quiet: boolean;
  readonly wide: boolean;
  readonly onAnswer: OnAnswer;
}): ReactNode {
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const kept = commands.filter((_, index) => !left.has(index));
  const several = commands.length > 1;
  const borrowed = from.person !== request.asks;
  return (
    <>
      <ul aria-label="What would run" className="flex min-w-0 flex-col divide-y border-y">
        {commands.map((command, index) => (
          <CommandLine
            key={command.does}
            command={command}
            wide={wide}
            picked={!left.has(index)}
            onPick={
              several
                ? (picked) => {
                    const next = new Set(left);
                    if (picked) {
                      next.delete(index);
                    } else {
                      next.add(index);
                    }
                    setLeft(next);
                  }
                : undefined
            }
          />
        ))}
      </ul>
      {borrowed ? (
        <p className="text-[12.5px] text-fg-2">
          {PEOPLE[from.person].first} can’t do this alone. If you allow it, it runs as you, and the
          history shows your name.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant={quiet ? "outline" : "default"}
          disabled={kept.length === 0}
          onClick={() => {
            onAnswer({ said: "Allow once", allowed: true, ran: kept });
          }}
        >
          {left.size === 0 ? "Allow once" : `Allow ${String(kept.length)} once`}
        </Button>
        {request.always === undefined || left.size > 0 ? null : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onAnswer({ said: "Allow always for this routine", allowed: true, ran: kept });
            }}
          >
            Allow always for this routine
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-fg-2"
          onClick={() => {
            onAnswer({ said: "Don’t allow", allowed: false, ran: [] });
          }}
        >
          Don’t allow
        </Button>
      </div>
      {request.always === undefined || left.size > 0 ? null : (
        <p className="text-[12.5px] text-fg-3">{request.always}</p>
      )}
    </>
  );
}

function Choices({
  choices,
  wide,
  onAnswer,
}: {
  readonly choices: readonly Choice[];
  readonly wide: boolean;
  readonly onAnswer: OnAnswer;
}): ReactNode {
  return (
    <>
      <ul
        className={cn(
          "-mx-2 grid min-w-0",
          wide && "gap-1 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]",
        )}
      >
        {choices.map(({ label, about }) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => {
                onAnswer({ said: label, allowed: true, ran: [] });
              }}
              className="group/pick flex h-full w-full min-w-0 items-center gap-3 rounded-control px-2 py-2 text-left outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[13.5px] font-medium">{label}</span>
                <span className="text-[12.5px] text-fg-2">{about}</span>
              </span>
              <ChevronRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-fg-3 group-hover/pick:text-foreground"
              />
            </button>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="ghost"
        className="-ml-3 self-start text-fg-2"
        onClick={() => {
          onAnswer({ said: "Leave it for now", allowed: false, ran: [] });
        }}
      >
        Leave it for now
      </Button>
    </>
  );
}

/** What was decided, by whom, and what ran, which everyone in the conversation sees. */
export function Decided({
  outcome,
  commands = [],
  me,
}: {
  readonly outcome: Outcome;
  /** Everything that was asked for, to say what the person left out. */
  readonly commands?: readonly AttachedCommand[] | undefined;
  readonly me: PersonId;
}): ReactNode {
  const { allowed, ran, said, by, at } = outcome;
  const leftOut = allowed ? commands.filter((command) => !ran.includes(command)) : [];
  const Icon = allowed ? CheckIcon : XIcon;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-[13px]">
      <p className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-full",
            allowed ? "bg-good-bg text-good" : "bg-neutral-bg text-neutral",
          )}
        >
          <Icon className="size-3" strokeWidth={3} />
        </span>
        <span className="font-medium">{said}</span>
        <span className="text-fg-3">
          {nameOf({ person: by, dipper: false }, me)}, {timeText(at)}
        </span>
      </p>
      {ran.map(({ does }) => (
        <p key={does} className="pl-6 text-fg-2">
          {does}
        </p>
      ))}
      {leftOut.map(({ does }) => (
        <p key={does} className="pl-6 text-fg-2">
          <span className="font-medium text-foreground">Left out:</span> {does}
        </p>
      ))}
    </div>
  );
}

interface RequestCardProps {
  readonly request: Request;
  readonly from: Author;
  readonly me: PersonId;
  /** Keeps the buttons unfilled where several requests show at once. */
  readonly quiet?: boolean;
  /** No card of its own, where it already sits in one. */
  readonly bare?: boolean;
  /** Uses the full width and less height, above the reply box. */
  readonly wide?: boolean;
  readonly onAnswer: OnAnswer;
}

export function RequestCard({
  request,
  from,
  me,
  quiet = false,
  bare = false,
  wide = false,
  onAnswer,
}: RequestCardProps): ReactNode {
  const { question, commands, choices, outcome, asks } = request;
  const waiting = outcome === undefined && asks !== me;
  return (
    <section
      aria-label={question}
      className={cn(
        "flex min-w-0 flex-col gap-3",
        !wide && "max-w-xl",
        !bare && "rounded-card bg-card p-4 shadow-card",
      )}
    >
      <h3 className="text-[14px] font-semibold wrap-anywhere">{question}</h3>
      {outcome === undefined ? null : <Decided outcome={outcome} commands={commands} me={me} />}
      {waiting ? (
        <>
          {commands?.map(({ does }) => (
            <p key={does} className="text-[13.5px] text-fg-2">
              {does}
            </p>
          ))}
          <p className="text-[12.5px] text-fg-3">Waiting for {PEOPLE[asks].first} to answer</p>
        </>
      ) : null}
      {outcome === undefined && !waiting && commands !== undefined ? (
        <Commands
          request={request}
          commands={commands}
          from={from}
          quiet={quiet}
          wide={wide}
          onAnswer={onAnswer}
        />
      ) : null}
      {outcome === undefined && !waiting && choices !== undefined ? (
        <Choices choices={choices} wide={wide} onAnswer={onAnswer} />
      ) : null}
    </section>
  );
}
