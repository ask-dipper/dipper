// A private suggestion in the Inbox (concept/inbox.md): what the person repeats, what Dipper
// proposes, and their answer. A yes sets nothing up by itself. It asks for it in a new private
// chat, where they agree to the routine or skill, or saves the preference in the words shown.
import type { InboxAnswer, InboxItem } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { useAction } from "../../data/action.ts";
import { hasCode } from "../../data/load.ts";
import { repeatedTimes, setUpLabel, setUpRequest } from "../../data/repeated-work.ts";
import { dayOf } from "../../data/when.ts";
import { usePageChat } from "../../page-chat.ts";
import { ApiError } from "../../response.ts";
import { Problem } from "../../states/problem.tsx";
import { COLUMN } from "./model.ts";
import type { SharedProps } from "./requests.tsx";

type Suggestion = NonNullable<InboxItem["suggestion"]>;
type Pattern = NonNullable<Suggestion["pattern"]>;
type Preference = NonNullable<Suggestion["preference"]>;
type Choice = Pick<InboxAnswer, "decision" | "value">;
type Decide = (choice: Choice) => Promise<void>;

const CHANGED = "This suggestion changed. Read it again before you answer.";

/** Sends the answer. One refused shows the suggestion as it stands now, and is never sent again. */
function decideOn({ item, reader, update }: SharedProps): Decide {
  return async (choice) => {
    const { id, version } = item;
    try {
      update(await reader.api.inboxAnswer({ id, version, ...choice }));
    } catch (error) {
      if (!hasCode(error, "conflict")) {
        throw error;
      }
      update(await reader.api.inboxGet(id));
      throw new ApiError(CHANGED, { code: "conflict" });
    }
  };
}

interface AnswerProps {
  readonly yes: string | undefined;
  readonly note: string;
  readonly ready?: boolean;
  readonly onYes: () => Promise<void>;
  readonly onNo: () => Promise<void>;
}

function Answer({ yes, note, ready = true, onYes, onNo }: AnswerProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <div className="grid gap-2">
      <p className="text-label text-fg-2">{note}</p>
      <div className="flex flex-wrap items-center gap-2">
        {yes === undefined ? null : (
          <Button
            size="sm"
            disabled={busy || !ready}
            onClick={() => {
              run(onYes);
            }}
          >
            {yes}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            run(onNo);
          }}
        >
          No thanks
        </Button>
      </div>
      <Problem text={problem} />
    </div>
  );
}

const decline = (decide: Decide) => async (): Promise<void> => decide({ decision: "decline" });

type Evidence = Pick<Pattern, "count" | "dates"> & Pick<SharedProps, "reader">;

function When({ count, dates, reader: { clock } }: Evidence): ReactNode {
  const days = dates.toSorted().map((day) => dayOf(day, clock.now, clock.timezone));
  return (
    <div className="grid gap-1 text-label text-fg-2">
      <p>{repeatedTimes({ count, dates }, clock.now, clock.timezone)}</p>
      {days.length > 1 ? <p className="wrap-anywhere">{days.join(", ")}</p> : null}
    </div>
  );
}

function RepeatedPattern({
  pattern,
  open,
  decide,
  reader,
}: Pick<SharedProps, "reader"> & {
  readonly pattern: Pattern;
  readonly open: boolean;
  readonly decide: Decide;
}): ReactNode {
  const chat = usePageChat();
  const { kind, summary, schedule, count, dates } = pattern;
  const ask = (): void => {
    chat?.ask({ text: setUpRequest(pattern) });
  };
  const yes = chat === undefined ? undefined : setUpLabel(pattern);
  return (
    <>
      {summary === undefined ? null : <p className="text-body wrap-anywhere">{summary}</p>}
      <When {...{ count, dates, reader }} />
      <p className="text-body">
        {kind === "routine"
          ? `Dipper can do this for you${schedule === undefined ? "" : `, ${schedule.charAt(0).toLowerCase()}${schedule.slice(1)}`}.`
          : "Dipper can save how you do it as a skill, to use whenever you ask."}
      </p>
      {open ? (
        <Answer
          yes={yes}
          note="Only you see this. You go over it in chat first, and nothing is set up until you say so."
          onYes={async () => {
            await decide({ decision: "allow" });
            ask();
          }}
          onNo={decline(decide)}
        />
      ) : (
        <div className="grid justify-items-start gap-2">
          <p className="text-label text-fg-2">You took this up.</p>
          {yes === undefined ? null : (
            <Button size="sm" variant="outline" onClick={ask}>
              Ask in chat again
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function SuggestedPreference({
  preference,
  decide,
  reader,
}: Pick<SharedProps, "reader"> & {
  readonly preference: Preference;
  readonly decide: Decide;
}): ReactNode {
  const id = useId();
  // Until they edit it, it follows what is proposed now. Their own words stay.
  const [edited, setEdited] = useState<string>();
  const words = edited ?? preference.value;
  const value = words.trim();
  return (
    <>
      <When count={preference.count} dates={preference.dates} reader={reader} />
      <div className="grid gap-1.5">
        <Label htmlFor={id}>What Dipper would remember</Label>
        <Input
          id={id}
          value={words}
          maxLength={500}
          onChange={(event) => {
            setEdited(event.target.value);
          }}
        />
      </div>
      <Answer
        yes="Use by default"
        ready={value !== ""}
        note="Only you see this. You can change it, or have Dipper forget it, in What Dipper knows."
        onYes={async () =>
          decide({ decision: "allow", ...(value === preference.value ? {} : { value }) })
        }
        onNo={decline(decide)}
      />
    </>
  );
}

function Body(props: SharedProps & { readonly suggestion: Suggestion }): ReactNode {
  const { item, reader, suggestion } = props;
  const { state, pattern, preference } = suggestion;
  const decide = decideOn(props);
  if (pattern !== undefined) {
    return <RepeatedPattern {...{ pattern, reader, decide }} open={state === "open"} />;
  }
  if (preference !== undefined && state === "open") {
    return <SuggestedPreference {...{ preference, reader, decide }} />;
  }
  return item.messages.map(({ id, text }) => (
    <p key={id} className="text-body wrap-anywhere">
      {text}
    </p>
  ));
}

export function Suggested(props: SharedProps & { readonly suggestion: Suggestion }): ReactNode {
  return (
    <div className="flex-1 overflow-y-auto px-5 py-6">
      <div className={`${COLUMN} grid gap-4`}>
        <h2 className="text-headline font-semibold wrap-anywhere">{props.item.subject}</h2>
        <Body {...props} />
      </div>
    </div>
  );
}
