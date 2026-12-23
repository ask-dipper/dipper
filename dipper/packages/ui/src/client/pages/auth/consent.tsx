// The pages an MCP client, such as Claude, sends someone to so it can act as them
// (packages/server/src/oauth.ts). /connect carries on once they have signed in, and
// /connect/allow asks them, the first time, to allow the app. Each page reads the app's request
// from its own address.
import { DatabaseIcon, EyeIcon, PencilLineIcon } from "lucide-react";
import { Bird } from "../../brand/bird.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Problem } from "../../states/problem.tsx";
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, McpClient } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useLoad } from "../../data/load.ts";

/** Every failure here has one remedy, since an app's request works once, for 10 minutes. */
const START_AGAIN = "That didn't work. Go back to the app and connect Dipper again.";

/**
 * The app's request: the parameters Dipper signed, without any the address picked up on the way,
 * which would break the signature.
 */
function signedRequest(search: string): string {
  const params = new URLSearchParams(search);
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  return new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
}

/** The card in the middle of a page that opens outside the app's shell. */
export function Card({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center px-2 py-4 sm:p-6">
      <div className="flex flex-col gap-5 rounded-card bg-card px-4 py-5 shadow-card sm:p-8">
        {children}
      </div>
    </main>
  );
}

/** Carries on the app's request once the person has signed in. */
export function ResumeConnectPage({
  api,
}: {
  readonly api: Pick<Api, "resumeConnect">;
}): ReactNode {
  const [problem, setProblem] = useState<string>();
  const request = signedRequest(window.location.search);
  const started = useRef<{ request: string; result: Promise<string> }>(undefined);
  useEffect(() => {
    if (started.current?.request !== request) {
      started.current = { request, result: api.resumeConnect(request) };
    }
    // Strict Mode repeats the effect, so subscribe again without consuming the request twice.
    let live = true;
    void started.current.result.then(
      (url) => {
        if (live) {
          window.location.assign(url);
        }
      },
      () => {
        if (live) {
          setProblem(START_AGAIN);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [api, request]);
  if (problem === undefined) {
    return <Dipping standalone label="Connecting Dipper…" />;
  }
  return (
    <Card>
      <h1 className="text-xl font-semibold">Connecting Dipper</h1>
      <Problem text={problem} />
    </Card>
  );
}

/** What the person answers: decline, allow all the app asked for, or allow only these scopes. */
type Answer = (allow: boolean, scope?: string) => void;

/** The scopes the app's request asks for, such as read, write, and offline_access. */
function requestedScopes(request: string): string[] {
  return (new URLSearchParams(request).get("scope") ?? "").split(" ").filter((s) => s !== "");
}

function AnswerButton(props: {
  readonly label: string;
  readonly answered: boolean;
  readonly onClick: () => void;
  readonly variant?: "outline" | "ghost";
}): ReactNode {
  return (
    <Button
      variant={props.variant ?? "default"}
      className={`h-auto min-h-11 whitespace-normal px-2 py-2 text-[13px] transition-colors sm:min-h-10 sm:px-4 sm:text-sm ${
        props.variant === "ghost"
          ? "bg-(--theme-accent-coral-tint) text-(--theme-accent-coral-strong) hover:bg-(--theme-accent-coral-tint) hover:text-(--theme-accent-coral-strong) hover:ring-1 hover:ring-inset hover:ring-current"
          : ""
      }`}
      disabled={props.answered}
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}

function DeveloperDisclosure(): ReactNode {
  return (
    <section className="flex gap-3">
      <DatabaseIcon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="space-y-1">
        <h2 className="font-semibold text-foreground">If you allow data-stack changes</h2>
        <p>The app can also act as a developer. It can:</p>
        <ul className="list-disc space-y-1.5 pl-5 marker:text-fg-3">
          <li>Run read-only SQL against the warehouse, including unmasked personal data.</li>
          <li>
            Draft, edit, rename, preview and publish metrics, segments, dimensions, cubes, views,
            joins, dbt models, snapshots, seeds and custom pipes.
          </li>
          <li>
            Turn sources on or off, manage their tables, history loads, schedules and lake moves,
            and cancel runs.
          </li>
          <li>
            Change your name, and manage people, groups, scopes, routines, skills, Home settings and
            chart colors.
          </li>
          <li>If you’re an admin, choose the workspace’s AI models and set its spending limits.</li>
        </ul>
      </div>
    </section>
  );
}

function Permissions({ choices }: { readonly choices: ConsentChoices }): ReactNode {
  return (
    <div className="flex flex-col gap-5 border-y py-5 text-sm leading-relaxed text-pretty text-fg-2">
      <section className="flex gap-3">
        <EyeIcon aria-hidden className="mt-0.5 size-5 shrink-0" />
        <div className="space-y-1">
          <h2 className="font-semibold text-foreground">What it can read</h2>
          <p>
            The app can read the data you can see in Dipper, including customer names and emails if
            you have permission to see them.
          </p>
          {choices.writes ? <p>With reading only, it can’t change anything.</p> : null}
        </div>
      </section>
      {choices.writes ? (
        <section className="flex gap-3">
          <PencilLineIcon aria-hidden className="mt-0.5 size-5 shrink-0" />
          <div className="space-y-1">
            <h2 className="font-semibold text-foreground">If you allow changes</h2>
            <p>Within your Dipper role, the app can also:</p>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-fg-3">
              <li>
                Draft, publish, lock or archive apps and hubs, and change who owns or sees them.
              </li>
              <li>
                Create spreadsheets, refresh warehouse tabs and save independent edits immediately.
                Changes that affect protected cells go into a draft the app can publish.
              </li>
              <li>
                Manage events, terms and alerts, edit the brand description and start data loads.
              </li>
              <li>Run scripts that read data and edit drafts in several steps at once.</li>
            </ul>
          </div>
        </section>
      ) : null}
      {choices.offersDeveloper ? <DeveloperDisclosure /> : null}
    </div>
  );
}

interface ConsentChoices {
  readonly writes: boolean;
  readonly offersDeveloper: boolean;
  readonly analystScopes: string | undefined;
  readonly readOnlyScopes: string | undefined;
}

function consentChoices(scopes: readonly string[], canUseDeveloper: boolean): ConsentChoices {
  const writes = scopes.includes("write");
  const asksDeveloper = writes && scopes.includes("developer");
  const offersDeveloper = asksDeveloper && canUseDeveloper;
  const withoutDeveloper = scopes.filter((scope) => scope !== "developer").join(" ");
  const readOnly = scopes.filter((scope) => scope !== "write" && scope !== "developer").join(" ");
  return {
    writes,
    offersDeveloper,
    analystScopes: asksDeveloper ? withoutDeveloper : undefined,
    readOnlyScopes: writes ? readOnly : undefined,
  };
}

/**
 * Names the app and asks the person to allow or decline it. An app that asks to write says what it
 * could change, and the person may allow it to read only. Developers whose app also requests the
 * developer scope see an extra option and disclosure for data-stack access.
 */
function AppQuestion({
  app,
  scopes,
  canUseDeveloper,
  problem,
  answered,
  answer,
}: {
  readonly app: McpClient;
  readonly scopes: readonly string[];
  readonly canUseDeveloper: boolean;
  readonly problem: string | undefined;
  readonly answered: boolean;
  readonly answer: Answer;
}): ReactNode {
  const client = URL.canParse(app.client_id) ? new URL(app.client_id) : null;
  if (client?.protocol !== "https:" || client.host === "") {
    return <Problem text={START_AGAIN} />;
  }
  const choices = consentChoices(scopes, canUseDeveloper);
  return (
    <>
      {/* The website the app's client file lives on comes first, since another app can't claim
      it. Any app can call itself any name. */}
      <header className="flex items-center gap-3">
        <Bird size={60} followsPointer blinks />
        <div className="min-w-0 space-y-1 wrap-anywhere">
          <h1 className="text-xl font-semibold text-balance">
            <bdi>{client.host}</bdi> wants to {choices.writes ? "use" : "read"} Dipper as you
          </h1>
          {app.client_name === undefined ? null : (
            <p className="text-fg-2">
              It calls itself <bdi>{app.client_name}</bdi>.
            </p>
          )}
        </div>
      </header>
      <Permissions choices={choices} />
      <p className="text-fg-2">Only allow access if you just started this connection.</p>
      <Problem text={problem} />
      <Answers answered={answered} answer={answer} choices={choices} />
    </>
  );
}

function allowLabel(choices: ConsentChoices): string {
  if (choices.offersDeveloper) {
    return "Allow reading, app changes, and data-stack changes";
  }
  return choices.writes ? "Allow reading and changes" : "Allow";
}

/** Allow, optional narrowed choices when the app asks to write or develop, and Don't allow. */
function Answers({
  answered,
  answer,
  choices,
}: {
  readonly answered: boolean;
  readonly answer: Answer;
  readonly choices: ConsentChoices;
}): ReactNode {
  const allowScope = choices.offersDeveloper ? undefined : choices.analystScopes;
  return (
    <div
      className={
        choices.offersDeveloper
          ? "grid gap-2 sm:grid-cols-2"
          : "flex flex-col gap-2 min-[29rem]:flex-row min-[29rem]:flex-wrap min-[29rem]:[&>button:last-child]:ml-auto"
      }
    >
      <AnswerButton
        label={allowLabel(choices)}
        answered={answered}
        onClick={() => {
          answer(true, allowScope);
        }}
      />
      {choices.offersDeveloper ? (
        <AnswerButton
          label="Allow reading and app changes"
          variant="outline"
          answered={answered}
          onClick={() => {
            answer(true, choices.analystScopes);
          }}
        />
      ) : null}
      {choices.readOnlyScopes === undefined ? null : (
        <AnswerButton
          label="Allow reading only"
          variant="outline"
          answered={answered}
          onClick={() => {
            answer(true, choices.readOnlyScopes);
          }}
        />
      )}
      <AnswerButton
        label="Don't allow"
        variant="ghost"
        answered={answered}
        onClick={() => {
          answer(false);
        }}
      />
    </div>
  );
}

/** Asks the person whether the app may act as them. */
export function ConsentPage({
  api,
  canUseDeveloper = false,
  search = window.location.search,
}: {
  readonly api: Pick<Api, "mcpClient" | "answerApp">;
  readonly canUseDeveloper?: boolean;
  readonly search?: string;
}): ReactNode {
  usePageTitle("Connect an app");
  const request = signedRequest(search);
  const clientId = new URLSearchParams(request).get("client_id") ?? "";
  const load = useLoad(useCallback(async () => api.mcpClient(clientId), [api, clientId]));
  const [problem, setProblem] = useState<string>();
  // An answer works once, so the buttons stay off after the first.
  const [answered, setAnswered] = useState(false);
  const answer: Answer = (allow, scope) => {
    setAnswered(true);
    const sent =
      scope === undefined ? api.answerApp(request, allow) : api.answerApp(request, allow, scope);
    sent.then(
      (url) => {
        window.location.assign(url);
      },
      () => {
        setProblem(START_AGAIN);
      },
    );
  };
  if (load.state === "loading") {
    return <Dipping standalone label="Opening connection request…" />;
  }
  return (
    <Card>
      <Loaded load={load}>
        {(app) => (
          <AppQuestion
            app={app}
            scopes={requestedScopes(request)}
            canUseDeveloper={canUseDeveloper}
            problem={problem}
            answered={answered}
            answer={answer}
          />
        )}
      </Loaded>
    </Card>
  );
}
