// Keys to your tools (concept/settings.md#workspace): what a developer who isn't an admin sees at
// /settings/api. It takes only what the keys need, so it can't ask for the models, the AI
// providers' keys, or what AI may spend, which only admins read.
import type { ReactNode } from "react";
import type { Session } from "../../../api.ts";
import { useToast } from "../../../components/toast.tsx";
import { isDeveloper } from "../../../data/person.ts";
import { SettingsPanel, Section } from "../parts.tsx";
import { AppInstructionsSection } from "./app-instructions.tsx";
import { CannotSave } from "./cannot-save.tsx";
import { KeysSection } from "./keys.tsx";
import { LoadingRows } from "./loading.tsx";
import { useOpened } from "./opened.ts";
import type { ToolKeysApi } from "./page-state.ts";
import { useReader } from "./use-reader.ts";

/** The card's heading. The page has the name already. */
const CARD = "Keys";

interface ToolKeysProps {
  readonly api: ToolKeysApi;
  readonly session: Session;
}

export function ToolKeys({ api, session }: ToolKeysProps): ReactNode {
  const reader = useReader(api, session);
  const opened = useOpened();
  const [shown, toast] = useToast();
  const canEnter = session.signedIn && !session.picked;
  return (
    <SettingsPanel
      title="Keys to your tools"
      intro="The keys Dipper loads data with, and the ones functions use to read or change something in another tool."
    >
      {canEnter ? null : (
        <div className="rounded-card bg-info-bg px-5 py-3">
          <CannotSave />
        </div>
      )}
      {reader === undefined ? (
        <Section title={CARD}>
          <LoadingRows count={4} />
        </Section>
      ) : (
        <KeysSection
          {...{ api, opened, reader, toast, canEnter }}
          title={CARD}
          builds={isDeveloper(session)}
        />
      )}
      <AppInstructionsSection api={api} toast={toast} />
      {shown}
    </SettingsPanel>
  );
}
