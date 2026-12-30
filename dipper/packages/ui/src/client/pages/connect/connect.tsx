// Getting a tool's key step by step (concept/connectors.md#the-key), for a tool such as Shopify
// whose key takes work in the tool first: what to load, what to do there, the key with a test, and
// the first load. The steps come from Dipper Connectors, so nothing here names a tool.
import { CheckIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as serverApi, type Api, type Session } from "../../api.ts";
import { SourceIcon } from "../../components/source-icon.tsx";
import { useToast } from "../../components/toast.tsx";
import { TurnOnData } from "../../components/turn-on-data.tsx";
import { useLoad } from "../../data/load.ts";
import { isDeveloper, managesKeys } from "../../data/person.ts";
import type { TurnOnApi } from "../../data/turn-on.ts";
import { navigate } from "../../navigation/location.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { NotHere, NotHerePage } from "../../states/not-here.tsx";
import { Block, Shape } from "../../states/skeleton.tsx";
import { usePageTitle } from "../../states/title.ts";
import { CONNECT, DATA, useSetup, type ConnectApi, type GuidedForm, type Setup } from "./setup.ts";
import { Credentials, DataChoices, InTheTool, Tested } from "./steps.tsx";

const KEYS = "/settings/api#keys";

type PageApi = ConnectApi & TurnOnApi & Pick<Api, "getSourceKeyForm">;

interface ConnectToolPageProps {
  readonly source: string;
  readonly session: Session;
  readonly api?: PageApi;
}

/** What people call the tool: Shopify, for a key in shopify.json. */
function toolName(file: string): string {
  const words = file.replace(/\.json$/u, "").replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Open to whoever may open the keys in Settings. Anyone else asks the server for nothing. */
export function ConnectToolPage(props: ConnectToolPageProps): ReactNode {
  return managesKeys(props.session) ? (
    <ConnectTool {...props} />
  ) : (
    <NotHerePage
      reason="The link may be old, or the page isn’t open to you."
      action={{ label: "Go to your profile", href: "/settings/profile" }}
    />
  );
}

function ConnectTool({ source, session, api = serverApi }: ConnectToolPageProps): ReactNode {
  usePageTitle("Connect a tool");
  // Reading again after a save would drop what someone is part-way through.
  const load = useLoad(
    useCallback(async () => api.getSourceKeyForm(source), [api, source]),
    { followWrites: false },
  );
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 pt-8 pb-16">
      <Loaded
        load={load}
        skeleton={
          <Shape className="flex flex-col gap-6">
            <Block className="h-8 w-56" />
            <Block className="h-72 w-full" />
          </Shape>
        }
      >
        {({ setup, ...form }) =>
          setup === undefined ? (
            <NotHere
              level={1}
              reason="This tool has no steps to follow. Enter its key in Settings."
              action={{ label: "Go to your keys", href: KEYS }}
            />
          ) : (
            <Steps {...{ api, session }} form={{ ...form, setup }} />
          )
        }
      </Loaded>
    </main>
  );
}

/** The step on show, and the ways to move between steps. */
function useSteps(setup: Setup) {
  const [wanted, setWanted] = useState(DATA);
  const all = [
    { id: DATA, title: "Choose your data" },
    ...setup.steps.map(({ id, title }) => ({ id, title })),
    { id: CONNECT, title: "Connect and test" },
  ];
  // A changed choice can take the current step away.
  const found = all.findIndex(({ id }) => id === wanted);
  const index = found === -1 ? all.length - 1 : found;
  const go = (to: number): void => {
    setWanted(all[to]?.id ?? CONNECT);
  };
  return { all, index, step: all[index]?.id ?? CONNECT, title: all[index]?.title, setWanted, go };
}

/** Moves the focus to the step's heading when the step changes, but not when the page opens. */
function useStepFocus(step: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef(step);
  useEffect(() => {
    if (last.current !== step) {
      last.current = step;
      heading.current?.focus();
    }
  }, [step]);
  return heading;
}

interface StepsProps {
  readonly api: PageApi;
  readonly session: Session;
  readonly form: GuidedForm;
}

function Steps({ api, session, form }: StepsProps): ReactNode {
  const setup = useSetup(api, form);
  const steps = useSteps(setup);
  const name = toolName(form.file);
  const [toast, showToast] = useToast();
  const done = setup.connected && steps.step === CONNECT;
  const heading = useStepFocus(done ? "connected" : steps.step);
  return (
    <>
      <header className="flex items-center gap-3">
        <SourceIcon kind="library" name={form.file.replace(/\.json$/u, "")} />
        <h1 className="text-headline font-semibold">Connect {name}</h1>
      </header>
      <div className="grid items-start gap-6 md:grid-cols-[13rem_minmax(0,1fr)]">
        <Path setup={setup} steps={steps} />
        <section className="flex min-w-0 flex-col gap-5 rounded-card bg-card p-6 shadow-card">
          <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
            {done ? `${name} is connected` : steps.title}
          </h2>
          {done ? (
            <>
              <Tested setup={setup} goTo={steps.setWanted} />
              {isDeveloper(session) ? (
                <TurnOnData
                  api={api}
                  file={form.file}
                  name={name}
                  picked={setup.choices.flatMap(({ sources }) => sources)}
                  onTurnedOn={async () => Promise.resolve()}
                  onClose={() => {
                    navigate(KEYS);
                  }}
                  toast={showToast}
                />
              ) : (
                <p className="text-body text-pretty text-fg-2">
                  Nothing has loaded yet. Next, a developer turns the data on in Settings.
                </p>
              )}
            </>
          ) : (
            <Step setup={setup} steps={steps} />
          )}
        </section>
      </div>
      {toast}
    </>
  );
}

interface AtStep {
  readonly setup: Setup;
  readonly steps: ReturnType<typeof useSteps>;
}

/** Every step, to see what is ahead and go back to one. */
function Path({ setup, steps }: AtStep): ReactNode {
  const { test } = setup;
  const unfinished = test.state === "done" ? test.checks.map(({ step }) => step) : [];
  return (
    <nav aria-label="Setup steps">
      <ol className="flex flex-col gap-1">
        {steps.all.map(({ id, title }, at) => {
          const current = at === steps.index;
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={current ? "step" : undefined}
                // Which steps there are depends on the data, so that comes first.
                disabled={!current && setup.picked.size === 0}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-label enabled:hover:bg-hover disabled:text-fg-3",
                  current ? "font-semibold" : "text-fg-2",
                )}
                onClick={() => {
                  steps.go(at);
                }}
              >
                <Mark
                  number={at + 1}
                  done={setup.connected || (at < steps.index && !unfinished.includes(id))}
                  current={current}
                />
                {title}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The step's number, or a check once it is behind. */
function Mark(props: {
  readonly number: number;
  readonly done: boolean;
  readonly current: boolean;
}): ReactNode {
  const { number, done, current } = props;
  return (
    <span
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full text-badge tabular-nums",
        done ? "bg-good-bg text-good" : current ? "bg-info-bg text-info" : "bg-sunken text-fg-2",
      )}
    >
      {done ? <CheckIcon aria-hidden className="size-3.5" /> : number}
    </span>
  );
}

const BUTTON = {
  idle: "Test connection",
  saving: "Saving…",
  testing: "Testing…",
  failed: "Test again",
  done: "Test again",
} as const;

function Step({ setup, steps }: AtStep): ReactNode {
  const { step, index } = steps;
  const last = step === CONNECT;
  const busy = setup.test.state === "saving" || setup.test.state === "testing";
  const inTool = setup.steps.find(({ id }) => id === step);
  return (
    <form
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (last) {
          void setup.runTest();
        } else {
          steps.go(index + 1);
        }
      }}
    >
      {step === DATA ? <DataChoices setup={setup} /> : null}
      {inTool === undefined ? null : <InTheTool setup={setup} step={inTool} />}
      {last ? (
        <>
          <Credentials setup={setup} />
          <Tested setup={setup} goTo={steps.setWanted} />
        </>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={last ? !setup.ready || busy : setup.picked.size === 0}
        >
          {last ? BUTTON[setup.test.state] : step === DATA ? "Continue" : "I’ve done this"}
        </Button>
        {index === 0 ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              steps.go(index - 1);
            }}
          >
            Back
          </Button>
        )}
      </div>
    </form>
  );
}
