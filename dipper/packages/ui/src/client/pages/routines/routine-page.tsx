// One routine's page (concept/routines.md#interface-and-commands): what it does, its check, when it runs,
// and its runs, each with what it found. An admin opens anyone's routine, and only its owner sees
// what it does and its runs.
import {
  checkValues,
  pathOf,
  type RoutineRun,
  type RoutineView,
  type TaskCall,
} from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../vendor/shadcn/table.tsx";
import { Delivery, type Channel } from "../../components/alert/delivery.tsx";
import { useLoadSaves } from "../../data/ahead.ts";
import { Problem } from "../../states/problem.tsx";
import { Dipping } from "../../states/dipping.tsx";
import { api as dipperApi, type Api } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { errorMessage, useLoad, type Load } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { usePageTitle } from "../../states/title.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { OUTCOMES, StateOf } from "../../routines/table.tsx";
import { When } from "../../components/as-of-time.tsx";
import { CARD } from "../../components/card-style.ts";
import { COMPONENTS } from "../../wording/components.ts";
import { SwitchableWording, TechnicalOnly, useWording } from "../../wording/level.tsx";

type RoutinePageApi = Pick<Api, "getRoutine" | "routineRuns" | "changeDelivery" | "calendar">;

interface RoutinePageProps {
  readonly api?: RoutinePageApi;
  readonly id: string;
  readonly me?: string | null;
}

/** Each routine draws anew, so a change still saving on one never shows on the next. */
export const RoutinePage = (props: RoutinePageProps): ReactNode => (
  <OneRoutine key={props.id} {...props} />
);

function OneRoutine({ api = dipperApi, id, me }: RoutinePageProps): ReactNode {
  const held = useLoad(useCallback(async () => api.getRoutine(id), [api, id]));
  const { load: routine, send } = useLoadSaves(held);
  const runs = useLoad(useCallback(async () => api.routineRuns(id), [api, id]));
  const clock = useClock(api);
  usePageTitle(routine.state === "loaded" ? `${routine.value.name} · Routines` : "Routines");
  if (routine.state === "loading" || (routine.state === "loaded" && clock === undefined)) {
    return <Dipping label="Opening routine…" />;
  }
  const channel = routine.state === "loaded" ? channelOf(routine.value, me) : undefined;
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <Link href={pathOf({ page: "routines" })} className="text-label text-fg-2 hover:underline">
        ← Routines
      </Link>
      <Loaded load={routine}>
        {(found) => (clock === undefined ? null : <About routine={found} clock={clock} />)}
      </Loaded>
      {channel === undefined ? null : (
        <SendTo
          channel={channel}
          emailOff={routine.state === "loaded" ? routine.value.emailOff : undefined}
          save={async (chosen) =>
            send(
              (now) => ({
                ...now,
                channel: chosen,
                ...(now.check ? { check: { ...now.check, channel: chosen } } : {}),
              }),
              async () => api.changeDelivery(id, chosen),
            )
          }
        />
      )}
      <section aria-label="Runs" className={`${CARD} flex flex-col gap-3 px-6 py-5`}>
        <header className="flex flex-col gap-0.5">
          <h2 className="text-title font-semibold text-foreground">Runs</h2>
          <p className="text-label text-fg-3">Each time it ran, newest first.</p>
        </header>
        <RunsSeen load={runs} clock={clock} />
      </section>
    </main>
  );
}

/** Where the routine's reports and notices go, for its owner. */
const channelOf = (
  { channel, check, owner }: RoutineView,
  me: string | null | undefined,
): Channel | undefined =>
  me?.toLowerCase() === owner ? (channel ?? check?.channel ?? "inbox") : undefined;

/** Where a check's message goes, which its owner can change. */
function SendTo({
  channel,
  emailOff,
  save,
}: {
  readonly channel: Channel;
  readonly emailOff: string | undefined;
  readonly save: (channel: Channel) => Promise<unknown>;
}): ReactNode {
  const [problem, setProblem] = useState<string>();
  return (
    <div className={`${CARD} px-6 py-4`}>
      <Delivery
        value={channel}
        emailOff={emailOff}
        onChange={(chosen) => {
          setProblem(undefined);
          save(chosen).catch((error: unknown) => {
            setProblem(errorMessage(error));
          });
        }}
      />
      <Problem text={problem} />
    </div>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption font-medium text-fg-3">{label}</dt>
      <dd className="text-body wrap-anywhere text-foreground">{children}</dd>
    </div>
  );
}

const whenItWorks = (check: RoutineView["check"]): string =>
  check?.newData ? "When new data comes in" : check ? "When the check turns true" : "Each time";

function About({
  routine,
  clock,
}: {
  readonly routine: RoutineView;
  readonly clock: Clock;
}): ReactNode {
  const { check } = routine;
  return (
    <section aria-label="About this routine" className={`${CARD} flex flex-col gap-5 px-6 py-5`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-headline font-bold tracking-tight wrap-anywhere text-foreground">
            {routine.name}
          </h1>
          {typeof check?.note === "string" ? (
            <p className="text-body text-fg-2">{check.note}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <OpenChat conversation={routine.conversation} />
        </div>
      </header>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 lg:grid-cols-4">
        <Fact label="State">
          <StateOf routine={routine} />
        </Fact>
        <Fact label="Schedule">{routine.scheduleInWords}</Fact>
        <Fact label="Next run">
          {routine.nextRunAt === null ? "–" : <When at={routine.nextRunAt} clock={clock} />}
        </Fact>
        <Fact label="Owner">{routine.owner}</Fact>
      </dl>
      {typeof check?.app === "string" ? (
        <Link
          href={pathOf({ page: "app", app: check.app })}
          className="text-body text-brand-strong hover:underline"
        >
          Open its app
        </Link>
      ) : null}
      {check ? <Check sql={check.sql} words={routine.checkInWords} /> : null}
      <Work routine={routine} before={whenItWorks(check)} />
    </section>
  );
}

/** What its check watches for: in words, with the SQL for whoever reads or asks for it. */
function Check({
  sql,
  words,
}: {
  readonly sql: string;
  readonly words: string | undefined;
}): ReactNode {
  return (
    <SwitchableWording>
      {(button) => (
        <div className="flex flex-col items-start gap-1.5">
          <dl>
            <Fact label="Check">
              <CheckWords words={words} />
            </Fact>
          </dl>
          <TechnicalOnly>
            <pre className="w-full overflow-x-auto rounded-control bg-sunken px-3 py-2 font-mono text-caption text-foreground">
              {sql}
            </pre>
          </TechnicalOnly>
          <div className="-ml-3">{button}</div>
        </div>
      )}
    </SwitchableWording>
  );
}

function CheckWords({ words }: { readonly words: string | undefined }): ReactNode {
  const say = useWording(COMPONENTS);
  return words ?? say("checkInSql");
}

/** The chat it runs in, for whoever may read that. */
function OpenChat({
  conversation,
}: {
  readonly conversation: string | null | undefined;
}): ReactNode {
  const chat = usePageChat();
  if (chat === undefined || typeof conversation !== "string") {
    return null;
  }
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        chat.open(conversation);
      }}
    >
      Open its chat
    </Button>
  );
}

/** What the routine runs, which only its owner reads. An alert has nothing here. */
function Work({
  routine: { prompt, skill, task },
  before,
}: {
  readonly routine: RoutineView;
  readonly before: string;
}): ReactNode {
  const said = [typeof skill === "string" ? `Runs the skill ${skill}` : undefined, prompt]
    .filter(Boolean)
    .join("\n\n");
  if (task) {
    return (
      <Written title={before}>
        <TaskText task={task} />
      </Written>
    );
  }
  return said === "" ? null : <Written title={before}>{said}</Written>;
}

const TaskText = ({ task }: { readonly task: TaskCall }): ReactNode => (
  <code className="font-mono text-caption">
    {task.name.replace(/^\w+:/, "")} {JSON.stringify(task.input, undefined, 2)}
  </code>
);

function Written({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h2 className="text-caption font-medium text-fg-3">{title}</h2>
      <div className="overflow-x-auto rounded-control bg-sunken px-3 py-2 text-label whitespace-pre-wrap text-foreground">
        {children}
      </div>
    </div>
  );
}

/** The check's row as "value: 60,112, threshold: 50,000", without the column that says true or false. */
function valuesOf({ row, columns }: NonNullable<RoutineRun["check"]>): string {
  return checkValues(row ?? {}, columns)
    .map(([name, text]) => `${name}: ${text}`)
    .join(", ");
}

/** How a run went: what its check answered, or how its work did. */
function resultOf({ outcome, check }: RoutineRun): string {
  if (check === undefined || check.triggered === null) {
    return OUTCOMES[outcome];
  }
  return check.triggered ? "Check was true" : "Check was false";
}

const detailOf = ({ error, summary, check }: RoutineRun): string =>
  error ?? summary ?? (check ? valuesOf(check) : "");

/** Whether its message went out, with why one that was due didn't, where the run kept it. */
function ToldYou({ run: { check, outcome } }: { readonly run: RoutineRun }): ReactNode {
  if (check?.unsent !== undefined) {
    return `${check.sent ? "Yes" : "No"}. ${check.unsent}`;
  }
  if (outcome !== "ran" && check?.sent !== true) {
    return <span className="text-fg-3">–</span>;
  }
  return check?.sent === false ? "No" : "Yes";
}

/** Its runs, which only its owner may read: an admin who opens it is told so. */
function RunsSeen({
  load,
  clock,
}: {
  readonly load: Load<readonly RoutineRun[]>;
  readonly clock: Clock | undefined;
}): ReactNode {
  if (load.state === "failed" && load.code === "forbidden") {
    return <p className="py-2 text-body text-fg-3">Only its owner can see its runs.</p>;
  }
  return (
    <Loaded load={load}>
      {(runs) => (clock === undefined ? null : <Runs runs={runs} clock={clock} />)}
    </Loaded>
  );
}

function Runs({ runs, clock }: { readonly runs: readonly RoutineRun[]; readonly clock: Clock }) {
  if (runs.length === 0) {
    return <p className="py-2 text-body text-fg-3">It hasn’t run yet.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>What it found</TableHead>
          <TableHead>Told you</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => (
          <TableRow key={`${run.at} ${run.check === undefined ? "work" : "check"}`}>
            <TableCell>
              <When at={run.at} clock={clock} />
            </TableCell>
            <TableCell className="font-medium">{resultOf(run)}</TableCell>
            <TableCell className="whitespace-normal">{detailOf(run)}</TableCell>
            <TableCell className="whitespace-normal">
              <ToldYou run={run} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
