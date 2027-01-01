// AI and API keys (concept/settings.md#workspace): the models Dipper answers with, the keys it
// uses for AI and to reach other tools, and what it may spend. An admin changes each in place,
// with the command that commits it. No key ever comes back to the page. A developer who isn't an
// admin gets only the keys to other tools (tool-keys.tsx).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "../../../api.ts";
import { useToast } from "../../../components/toast.tsx";
import { useAnswers } from "../../../data/change-signal.ts";
import { isDeveloper } from "../../../data/person.ts";
import { useHash } from "../../../navigation/router.tsx";
import { Loaded } from "../../../states/loaded.tsx";
import { TileError } from "../../../states/tile-states.tsx";
import { SettingsPanel, Section } from "../parts.tsx";
import { AppInstructionsSection } from "./app-instructions.tsx";
import { useFresh } from "./fresh.ts";
import { JevSection } from "./jev.tsx";
import { KeysSection } from "./keys.tsx";
import { LimitsSection } from "./limits.tsx";
import { ModelsSection } from "./models.tsx";
import { onHostKey } from "./names.ts";
import { useOpened } from "./opened.ts";
import { followedByChat, type ApiSettingsApi } from "./page-state.ts";
import { ProvidersSection } from "./providers.tsx";
import { useReader } from "./use-reader.ts";
import { LoadingAi } from "./loading.tsx";
import { ToolKeys } from "./tool-keys.tsx";
import { TopLine, type TopLineProps } from "./top-line.tsx";

interface ApiSettingsProps {
  readonly api: ApiSettingsApi;
  readonly session: Session;
}

/** Shows the part of the page a link names, such as #limits, once the page is there. */
function useJump(ready: boolean): void {
  const hash = useHash();
  useEffect(() => {
    if (ready && hash !== "") {
      const parts = [...document.querySelectorAll<HTMLElement>("[data-part]")];
      const part = parts.find(({ dataset }) => dataset["part"] === hash.slice(1));
      part?.scrollIntoView({ block: "start" });
    }
  }, [ready, hash]);
}

/** The server writes down what an answer cost just after it ends, so the read waits a moment. */
const SPEND_WRITTEN_MS = 1000;

/** A count that goes up once the spend of an answer in chat can be read. */
function useSpent(): number {
  const answers = useAnswers();
  const [read, setRead] = useState(answers);
  useEffect(() => {
    const timer = setTimeout(() => {
      setRead(answers);
    }, SPEND_WRITTEN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [answers]);
  return read;
}

/** The page this person may see. Everything about AI is read only for an admin. */
export function ApiSettingsSection(props: ApiSettingsProps): ReactNode {
  return props.session.admin ? <EverySetting {...props} /> : <ToolKeys {...props} />;
}

function EverySetting({ api: calls, session }: ApiSettingsProps): ReactNode {
  const api = useMemo(() => followedByChat(calls), [calls]);
  const { load, keep, refresh } = useFresh(useCallback(async () => api.getAiSettings(), [api]));
  const usage = useFresh(
    useCallback(async () => api.usageStatus(), [api]),
    {
      again: useSpent(),
    },
  );
  const reader = useReader(api, session);
  const opened = useOpened();
  const [shown, toast] = useToast();
  const spent = usage.load.state === "loaded" ? usage.load.value : undefined;
  const settings = load.state === "loaded" ? load.value : undefined;
  useJump(load.state === "loaded" && usage.load.state !== "loading" && reader !== undefined);
  return (
    <SettingsPanel
      title="AI and API keys"
      intro="The AI models Dipper answers with, the keys it uses, and how much it may spend."
    >
      {reader === undefined ? (
        <LoadingAi />
      ) : (
        <>
          <Loaded
            load={load}
            skeleton={<LoadingAi />}
            failed={({ message, retry }) => <FailedAi message={message} onRetry={retry} />}
          >
            {(loaded) => (
              <AiParts
                {...{ api, opened, reader, toast, keep, refresh }}
                settings={loaded}
                usage={spent}
              />
            )}
          </Loaded>
          <div data-part="limits" className="scroll-mt-20">
            <LimitsSection
              {...{ api, usage, toast }}
              onHost={settings !== undefined && onHostKey(settings) !== undefined}
            />
          </div>
          <div data-part="keys" className="scroll-mt-20">
            <KeysSection
              title="Keys to your tools"
              {...{ api, opened, reader, toast }}
              canEnter={session.signedIn && !session.picked}
              builds={isDeveloper(session)}
            />
          </div>
        </>
      )}
      <AppInstructionsSection api={api} toast={toast} />
      {shown}
    </SettingsPanel>
  );
}

function FailedAi(props: {
  readonly message: string;
  readonly onRetry: (() => void) | undefined;
}): ReactNode {
  return (
    <Section title="AI models and keys">
      <div className="py-6">
        <TileError {...props} heading="Couldn’t load this." />
      </div>
    </Section>
  );
}

function AiParts({ usage, ...props }: TopLineProps): ReactNode {
  return (
    <>
      <TopLine {...props} usage={usage} />
      <ModelsSection {...props} />
      <ProvidersSection {...props} hostUsed={usage?.host?.used === true} />
      <JevSection {...props} />
    </>
  );
}
