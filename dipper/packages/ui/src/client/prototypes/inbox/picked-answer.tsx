// What a message asks, over the reply box in round three. The question leads, the consequences
// come before the buttons, and every way to answer looks like something to press.
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { PEOPLE } from "./data.ts";
import type { AttachedCommand, Author, Choice, Request } from "./model.ts";
import { CommandLine, type OnAnswer } from "./request.tsx";

const NOTHING_RAN = { allowed: false, ran: [] } as const;

function Commands({
  request: { always, asks },
  commands,
  from,
  onAnswer,
}: {
  readonly request: Request;
  readonly commands: readonly AttachedCommand[];
  readonly from: Author;
  readonly onAnswer: OnAnswer;
}): ReactNode {
  const [left, setLeft] = useState<ReadonlySet<AttachedCommand>>(new Set());
  const kept = commands.filter((command) => !left.has(command));
  const all = kept.length === commands.length;
  // "Once" only means something beside "always".
  const once = always === undefined ? "Allow" : "Allow once";
  const some = `Allow ${String(kept.length)} of ${String(commands.length)}`;
  return (
    <>
      <ul
        aria-label="What would run"
        className="flex min-w-0 flex-col divide-y rounded-control border bg-card px-3"
      >
        {commands.map((command) => (
          <CommandLine
            key={command.does}
            command={command}
            wide
            picked={!left.has(command)}
            onPick={
              commands.length === 1
                ? undefined
                : (picked) => {
                    setLeft(
                      picked
                        ? new Set([...left].filter((each) => each !== command))
                        : new Set([...left, command]),
                    );
                  }
            }
          />
        ))}
      </ul>
      {from.person === asks ? null : (
        <p className="text-[13px] text-fg-2">
          {PEOPLE[from.person].first} can’t do this alone. If you allow it, it runs as you, and the
          history shows your name.
        </p>
      )}
      {always === undefined || !all ? null : (
        <p className="text-[13px] text-fg-2">{always}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={kept.length === 0}
          onClick={() => {
            onAnswer({ said: all ? once : some, allowed: true, ran: kept });
          }}
        >
          {all || kept.length === 0 ? once : some}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onAnswer({ said: "Don’t allow", ...NOTHING_RAN });
          }}
        >
          Don’t allow
        </Button>
        {always === undefined || !all ? null : (
          <Button
            size="sm"
            variant="ghost"
            className="-mr-3 ml-auto text-fg-2"
            onClick={() => {
              onAnswer({ said: "Allow always for this routine", allowed: true, ran: kept });
            }}
          >
            Allow always for this routine
          </Button>
        )}
      </div>
    </>
  );
}

function Choices({
  choices,
  onAnswer,
}: {
  readonly choices: readonly Choice[];
  readonly onAnswer: OnAnswer;
}): ReactNode {
  return (
    <ul className="grid gap-2 sm:grid-cols-3">
      {choices.map(({ label, about }) => (
        <li key={label} className="flex min-w-0">
          <button
            type="button"
            onClick={() => {
              onAnswer({ said: label, allowed: true, ran: [] });
            }}
            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-control border border-line-strong bg-card p-3 text-left outline-none transition-colors duration-150 hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <span className="text-[13.5px] font-semibold">{label}</span><span className="text-[12.5px] text-fg-2">{about}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function PickedAnswer({
  request,
  from,
  onAnswer,
}: {
  readonly request: Request;
  readonly from: Author;
  readonly onAnswer: OnAnswer;
}): ReactNode {
  const { question, commands, choices } = request;
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 id={id} className="text-base font-semibold wrap-anywhere">
          {question}
        </h3>
        {choices === undefined ? null : (
          <Button
            size="sm"
            variant="ghost"
            className="-mr-3 text-fg-2"
            onClick={() => {
              onAnswer({ said: "Leave it for now", ...NOTHING_RAN });
            }}
          >
            Leave it for now
          </Button>
        )}
      </div>
      {commands === undefined ? null : (
        <Commands request={request} commands={commands} from={from} onAnswer={onAnswer} />
      )}
      {choices === undefined ? null : <Choices choices={choices} onAnswer={onAnswer} />}
    </section>
  );
}
