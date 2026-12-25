// /connect/device, where `dipper login` sends someone to sign a CLI in as them
// (packages/server/src/device-sign-in.ts). The terminal and this page show the same code. A CLI
// can call its computer anything, so the code, not the name, says whose request this is.
import { readDeviceScope, type DeviceRequest } from "@dipper/core/browser";
import { TerminalIcon } from "lucide-react";
import { useCallback, useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import type { Api } from "../../api.ts";
import { Bird } from "../../brand/bird.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import { Dipping } from "../../states/dipping.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { AnswerButton, Card } from "./connect-card.tsx";

/** Every failure here has one remedy, since a code works once, for 10 minutes. */
const START_AGAIN = "That code didn't work. Sign in from your terminal again and use its new code.";

type DeviceApi = Pick<Api, "deviceRequest" | "answerDevice">;

/** A code in two halves, as people read it aloud: ABCD-EFGH. */
function spaced(code: string): string {
  const plain = code.replace(/[^a-z0-9]/giu, "").toUpperCase();
  return plain.length === 8 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : plain;
}

/** For someone who opened the page without the link their terminal shows. */
function CodeForm({ onCode }: { readonly onCode: (code: string) => void }): ReactNode {
  const [typed, setTyped] = useState("");
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onCode(typed.trim());
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <h1 className="text-headline font-semibold">Sign in the Dipper CLI</h1>
      <label className="flex flex-col gap-1.5 text-body font-medium">
        Code from your terminal
        <Input
          required
          pattern=".*\S.*"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="font-mono"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </label>
      <Button type="submit">Continue</Button>
    </form>
  );
}

function access({ scope }: DeviceRequest): string {
  return scope === "read"
    ? "It will only read: the data you can see in Dipper, including customer names and emails if you have permission to see them. It can’t change anything."
    : "It can do everything you can do in Dipper: read the data you can see, and make any change your role allows, with no question first.";
}

function Heading({
  email,
  scope,
}: {
  readonly email: string | undefined;
  readonly scope: DeviceRequest["scope"];
}): ReactNode {
  return (
    <header className="flex items-center gap-3">
      <Bird size={60} followsPointer blinks />
      <div className="min-w-0 space-y-1 wrap-anywhere">
        <h1 className="text-headline font-semibold text-balance">
          The Dipper CLI wants to {scope === "read" ? "read" : "use"} Dipper as you
        </h1>
        <p className="text-fg-2">
          {email === undefined ? (
            "It signs in as you, not as the person you picked to view as."
          ) : (
            <>
              You’re signed in as <bdi>{email}</bdi>.
            </>
          )}
        </p>
      </div>
    </header>
  );
}

/** What to check against the terminal, and what allowing it gives away. */
function Details({
  code,
  request,
}: {
  readonly code: string;
  readonly request: DeviceRequest;
}): ReactNode {
  const { scope, machine } = request;
  return (
    <div className="flex flex-col gap-5 border-y py-5 text-body leading-relaxed text-pretty text-fg-2">
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2">
        <dt>Code</dt>
        <dd className="font-mono text-headline font-semibold tracking-wider text-foreground">
          {spaced(code)}
        </dd>
        <dt>Computer</dt>
        <dd className="font-medium text-foreground wrap-anywhere">
          <bdi>{machine ?? "Not named"}</bdi>
        </dd>
        <dt>Access</dt>
        <dd className="font-medium text-foreground">
          {scope === "read" ? "Read only" : "Read and make changes"}
        </dd>
      </dl>
      <section className="flex gap-3">
        <TerminalIcon aria-hidden className="mt-0.5 size-5 shrink-0" />
        <p>{access(request)}</p>
      </section>
    </div>
  );
}

function Question({
  code,
  email,
  request,
  onAnswer,
  busy,
  problem,
}: {
  readonly code: string;
  readonly email: string | undefined;
  readonly request: DeviceRequest;
  readonly onAnswer: (allow: boolean) => void;
  readonly busy: boolean;
  readonly problem: string | undefined;
}): ReactNode {
  const { scope } = request;
  return (
    <>
      <Heading email={email} scope={scope} />
      <Details code={code} request={request} />
      <p className="text-fg-2">
        Only allow this if you just signed in from your own terminal and it shows this same code. If
        someone sent you this link, don’t allow it.
      </p>
      <Problem text={problem} />
      <div className="flex flex-col gap-2 min-[29rem]:flex-row min-[29rem]:justify-between">
        <AnswerButton
          label={scope === "read" ? "Allow reading only" : "Allow reading and changes"}
          answered={busy}
          onClick={() => {
            onAnswer(true);
          }}
        />
        <AnswerButton
          label="Don't allow"
          variant="ghost"
          answered={busy}
          onClick={() => {
            onAnswer(false);
          }}
        />
      </div>
    </>
  );
}

function Answered({ allowed }: { readonly allowed: boolean }): ReactNode {
  return (
    <div role="status" className="space-y-1">
      <h1 className="text-headline font-semibold">
        {allowed ? "The CLI is signed in" : "Not allowed"}
      </h1>
      <p className="text-fg-2">
        {allowed
          ? "Go back to your terminal. You can close this page."
          : "The CLI wasn’t signed in. You can close this page."}
      </p>
    </div>
  );
}

const startAgain = () => START_AGAIN;

function DeviceQuestion({
  api,
  code,
  email,
}: {
  readonly api: DeviceApi;
  readonly code: string;
  readonly email: string | undefined;
}): ReactNode {
  const load = useLoad(useCallback(async () => api.deviceRequest(code), [api, code]));
  // An answer works once, so the buttons stay off after one that worked.
  const { busy, problem, run } = useAction({ message: startAgain });
  const [allowed, setAllowed] = useState<boolean>();
  if (allowed !== undefined) {
    return <Answered allowed={allowed} />;
  }
  return (
    <Loaded
      load={load}
      skeleton={<Dipping label="Opening sign-in request…" />}
      failed={() => <Problem text={START_AGAIN} />}
    >
      {({ status, scope }) => {
        const request = status === "pending" ? readDeviceScope(scope) : undefined;
        return request === undefined ? (
          <Problem text={START_AGAIN} />
        ) : (
          <Question
            code={code}
            email={email}
            request={request}
            busy={busy}
            problem={problem}
            onAnswer={(allow) => {
              run(async () => {
                await api.answerDevice(code, allow);
                setAllowed(allow);
              });
            }}
          />
        );
      }}
    </Loaded>
  );
}

/** Asks the person whether the CLI showing this code may act as them. */
export function DevicePage({
  api,
  email,
  search = window.location.search,
}: {
  readonly api: DeviceApi;
  readonly email: string | undefined;
  readonly search?: string;
}): ReactNode {
  usePageTitle("Sign in the CLI");
  const [code, setCode] = useState(() => new URLSearchParams(search).get("user_code") ?? "");
  return (
    <Card>
      {code === "" ? (
        <CodeForm onCode={setCode} />
      ) : (
        <DeviceQuestion api={api} code={code} email={email} />
      )}
    </Card>
  );
}
