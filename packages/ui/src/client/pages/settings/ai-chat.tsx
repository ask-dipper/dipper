// Settings → AI chat (concept/settings.md#workspace), where admins connect an AI provider, choose
// and test the AI model, and turn chat on or off for the workspace.
import type { AiSetupView, AiTestProblem, AiTestResult } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import type { Api, Session } from "../../api.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { useAction } from "../../data/action.ts";
import { reportChatChanged } from "../../data/change-signal.ts";
import { CHAT_OFF } from "../../data/chat-off.ts";
import { useClock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { AiKeys } from "./ai-keys.tsx";
import { AiModelPicker } from "./ai-model-picker.tsx";
import { PanelHeader, Row, Rows, Section } from "./parts.tsx";

export type AiChatApi = Pick<
  Api,
  "calendar" | "getAiSetup" | "saveAiKey" | "removeAiKey" | "testAi" | "setAi"
>;

interface AiChatProps {
  readonly api: AiChatApi;
  readonly session: Session;
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** A test costs a fraction of a cent, which two decimals would round to nothing. */
const SMALL_USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 2,
});

export function AiChatSection({ api, session }: AiChatProps): ReactNode {
  const load = useLoad(useCallback(async () => api.getAiSetup(), [api]));
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="AI chat"
        intro="Lets everyone in the workspace ask Dipper about your data. The workspace pays the AI provider, and each person’s share shows under Usage."
      />
      <Loaded load={load}>{(view) => <Setup loaded={view} api={api} session={session} />}</Loaded>
      <OwnPlan email={session.current} />
    </div>
  );
}

function Setup({ loaded, api, session }: AiChatProps & { loaded: AiSetupView }): ReactNode {
  const [changed, setChanged] = useState<AiSetupView>();
  const clock = useClock(api);
  const view = changed ?? loaded;
  const onChange = (next: AiSetupView): void => {
    setChanged(next);
    reportChatChanged();
  };
  if (clock === undefined) {
    return null;
  }
  return (
    <>
      <AiKeys
        api={api}
        providers={view.providers}
        clock={clock}
        signedIn={session.signedIn && !session.picked}
        onChange={onChange}
      />
      <Chat view={view} api={api} onChange={onChange} />
    </>
  );
}

interface ChatProps {
  readonly view: AiSetupView;
  readonly api: AiChatApi;
  readonly onChange: (view: AiSetupView) => void;
}

function Chat({ view, api, onChange }: ChatProps): ReactNode {
  const connected = view.providers.filter(({ key }) => key.source !== "none");
  const suggested = connected.find((provider) => provider.suggested !== undefined)?.suggested;
  const [picked, setPicked] = useState<string>();
  const model = picked ?? view.model ?? suggested;
  const fixed = view.managedBy !== "workspace";
  // A new key starts the test over, so an old result never speaks for it.
  const keysSaved = view.providers.map(({ key }) => key.setAt ?? key.source).join();
  return (
    <Section
      title="Chat"
      aside={
        <StatusChip tone={view.on ? "bg-good-bg text-good" : "bg-sunken text-fg-2"}>
          {view.on ? "On" : "Off"}
        </StatusChip>
      }
    >
      <Rows>
        <Row label="AI model" hint="What new conversations run on.">
          {fixed ? (
            <span className="wrap-anywhere text-foreground">{view.model}</span>
          ) : (
            <ModelChoice connected={connected} value={model} onChange={setPicked} />
          )}
        </Row>
        <TestRow key={`${String(model)} ${keysSaved}`} model={model} view={view} api={api} />
        <Row
          label="Monthly ceiling"
          hint={
            view.ceilingUsd === null
              ? "Whoever runs Dipper can set one."
              : "Chat stops here until next month."
          }
        >
          {view.ceilingUsd === null ? "No ceiling" : USD.format(view.ceilingUsd)}
        </Row>
        <Row label="Everyone’s chat">
          {fixed ? (
            <FixedNote managedBy={view.managedBy} />
          ) : (
            <Switch view={view} model={model} api={api} onChange={onChange} />
          )}
        </Row>
      </Rows>
    </Section>
  );
}

function ModelChoice({
  connected,
  value,
  onChange,
}: {
  readonly connected: AiSetupView["providers"];
  readonly value: string | undefined;
  readonly onChange: (model: string) => void;
}): ReactNode {
  const none = connected.length === 0;
  return (
    <>
      <AiModelPicker providers={connected} value={value} disabled={none} onChange={onChange} />
      {none ? <span>Add a provider key first.</span> : null}
    </>
  );
}

function FixedNote({ managedBy }: Pick<AiSetupView, "managedBy">): ReactNode {
  return (
    <span className="text-pretty">
      {managedBy === "personal"
        ? "This Dipper answers with a developer’s own AI plan, for local work only. Start it without that sign-in to use the workspace’s key."
        : "Whoever runs Dipper chose this AI model when they started it, so it can’t be changed here."}
    </span>
  );
}

const PROBLEMS: Readonly<Record<AiTestProblem, string>> = {
  no_key: "Save a key for this model’s provider first.",
  key_refused:
    "The provider refused the key. Check that you copied all of it and that it’s active.",
  model_refused: "The provider didn’t accept this model for your account. Choose another.",
  limit: "The provider account is out of credit or over its limit. Check its billing page.",
  unreachable: "The provider didn’t answer. Try again in a minute.",
};

function testText({ problem, costUsd }: AiTestResult): string {
  const cost = costUsd > 0 ? ` The test cost ${SMALL_USD.format(costUsd)}.` : "";
  return `${problem === undefined ? "It works." : PROBLEMS[problem]}${cost}`;
}

interface TestRowProps extends Pick<ChatProps, "view" | "api"> {
  readonly model: string | undefined;
}

/** What a test of the model costs, before anyone runs one. */
function costHint(view: AiSetupView, model: string | undefined): string {
  const listed = view.providers.flatMap(({ models }) => models).find(({ id }) => id === model);
  return listed === undefined
    ? "Sends one short message, which the provider charges for."
    : `Sends one short message. Costs up to about ${SMALL_USD.format(listed.testUsd)}.`;
}

function TestRow({ model, view, api }: TestRowProps): ReactNode {
  const [result, setResult] = useState<AiTestResult>();
  const { busy, problem, run } = useAction({ again: true });
  const provider = view.providers.find(({ id }) => model?.startsWith(`${id}/`) === true);
  return (
    <Row label="Connection" hint={costHint(view, model)}>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || model === undefined || provider?.key.source === "none"}
        onClick={() => {
          run(async () => {
            setResult(undefined);
            setResult(model === undefined ? undefined : await api.testAi(model));
          });
        }}
      >
        {busy ? "Testing…" : "Test connection"}
      </Button>
      {result === undefined ? null : (
        <p
          role="status"
          className={result.ok ? "min-w-0 flex-1 text-good" : "min-w-0 flex-1 text-destructive"}
        >
          {testText(result)}
        </p>
      )}
      <Problem text={problem} />
    </Row>
  );
}

function Switch({
  view,
  model,
  api,
  onChange,
}: ChatProps & { readonly model: string | undefined }): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  const save = (): void => {
    run(async () => {
      onChange(await api.setAi(true, model));
    });
  };
  const ready =
    model !== undefined &&
    view.providers.find(({ id }) => model.startsWith(`${id}/`))?.key.source !== "none";
  return (
    <>
      <span className="min-w-0 flex-1 text-pretty">{stateText(view, model)}</span>
      {view.on && model === view.model ? null : (
        <Button size="sm" disabled={busy || !ready} onClick={save}>
          {view.on ? "Use this model" : "Turn on"}
        </Button>
      )}
      {view.on ? (
        <ConfirmRemove
          name="AI chat"
          action="Turn off"
          disabled={busy}
          onConfirm={async () => {
            onChange(await api.setAi(false));
          }}
        />
      ) : null}
      <Problem text={problem} />
    </>
  );
}

function stateText(view: AiSetupView, model: string | undefined): string {
  if (!view.on) {
    return view.reason === undefined ? "Off." : CHAT_OFF[view.reason];
  }
  return model === view.model
    ? "On. Turning it off hides conversations until it’s back on, and stops routines."
    : "Switching stops answers in progress. Conversations already started keep the model they have.";
}

/** Developer chat on a Mac (DEVELOPMENT.md#developer-chat-on-a-mac), which nobody sets up here. */
function OwnPlan({ email }: { readonly email: string | null }): ReactNode {
  return (
    <Section title="A developer’s own AI plan">
      <div className="flex flex-col gap-2 px-5 py-4 text-[13.5px] text-pretty text-fg-2">
        <p>
          A developer who is also an admin can chat with this workspace from Chrome on their Mac,
          using their own ChatGPT plan. It’s separate from the chat above: nobody else’s questions,
          routines, or summaries ever use it.
        </p>
        <p>
          In a copy of Dipper’s code on the Mac, sign in to Pi, then run{" "}
          <code className="wrap-anywhere">
            pnpm support {window.location.origin} --as {email ?? "you@company.com"}
          </code>
          . The sign-in stays on the Mac, so never paste it here or copy it to a server. Workspace
          data then goes to that person’s own AI account, so check that your company allows it.
        </p>
      </div>
    </Section>
  );
}
