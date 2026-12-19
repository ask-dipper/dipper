// The pages an MCP client, such as Claude, sends someone to so it can act as them
// (packages/server/src/oauth.ts). /connect carries on once they have signed in, and
// /connect/allow asks them, the first time, to allow the app. Each page reads the app's request
// from its own address.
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

function Card({ children }: { readonly children: ReactNode }): ReactNode {
  return <main className="mx-auto flex w-full max-w-sm flex-col gap-6 p-6 pt-24">{children}</main>;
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
  readonly outline?: boolean;
}): ReactNode {
  return (
    <Button
      variant={props.outline === true ? "outline" : "default"}
      disabled={props.answered}
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}

function DeveloperDisclosure(): ReactNode {
  return (
    <p>
      If you also allow data-stack changes, the app can act as a developer: it can draft, edit,
      rename, preview, and publish metrics, segments, dimensions, cubes, views, joins, dbt models,
      snapshots, seeds, and custom pipes; turn data sources on or off and manage their tables,
      history loads, schedules, and lake moves; cancel runs; manage people, groups, scopes,
      routines, skills, Home settings, and chart colors; and run read-only SQL queries against the
      warehouse, including unmasked personal data.
    </p>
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
      <h1 className="text-xl font-semibold">
        {client.host} wants to {choices.writes ? "use" : "read"} Dipper as you
      </h1>
      {app.client_name === undefined ? null : <p>It calls itself {app.client_name}.</p>}
      <div className="flex flex-col gap-2 text-sm">
        <p>
          The app can read the data you have access to in Dipper. That can include customer names
          and emails if you have permission to see them.
        </p>
        {choices.writes ? (
          <>
            <p>
              If you allow changes, the app can act within your Dipper role. It can draft, publish,
              lock, and archive apps and hubs, or change who owns and sees them. It can create
              spreadsheets, refresh warehouse tabs and save independent edits immediately. Changes
              that affect protected cells go into a draft the app can publish. It can also manage
              events and terms, edit the brand’s description, start data loads, and manage your
              alerts.
            </p>
            {choices.offersDeveloper ? <DeveloperDisclosure /> : null}
            <p>
              With reading only, the app can still read this data, but it can’t change anything.
            </p>
          </>
        ) : null}
        <p>Allow it only if you just connected Dipper to it.</p>
      </div>
      <Problem text={problem} />
      <Answers answered={answered} answer={answer} choices={choices} />
    </>
  );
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
  const allowLabel = choices.offersDeveloper
    ? "Allow reading, app changes, and data-stack changes"
    : choices.readOnlyScopes === undefined
      ? "Allow"
      : "Allow reading and changes";
  return (
    <div className="flex flex-wrap gap-3">
      <AnswerButton
        label={allowLabel}
        answered={answered}
        onClick={() => {
          answer(true, allowScope);
        }}
      />
      {choices.offersDeveloper ? (
        <AnswerButton
          label="Allow reading and app changes"
          outline
          answered={answered}
          onClick={() => {
            answer(true, choices.analystScopes);
          }}
        />
      ) : null}
      {choices.readOnlyScopes === undefined ? null : (
        <AnswerButton
          label="Allow reading only"
          outline
          answered={answered}
          onClick={() => {
            answer(true, choices.readOnlyScopes);
          }}
        />
      )}
      <AnswerButton
        label="Don't allow"
        outline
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
}: {
  readonly api: Pick<Api, "mcpClient" | "answerApp">;
  readonly canUseDeveloper?: boolean;
}): ReactNode {
  const request = signedRequest(window.location.search);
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
