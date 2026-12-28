// Settings (concept/settings.md): Your account for everyone and, for admins and developers, Workspace, in a left
// list. `section` is the part of the address after /settings/, and /settings opens Profile. An
// address the list doesn't offer this person shows that the page isn't here, inside Settings.
import type { ReactNode } from "react";
import { api as serverApi, type Session } from "../../api.ts";
import { Rail } from "../../components/rail.tsx";
import {
  SETTINGS_SECTIONS,
  type SettingsSectionId,
  type SettingsSectionMeta,
} from "../../navigation/settings-sections.ts";
import type { RoutineTableApi } from "../../routines/table.tsx";
import { NotHere } from "../../states/not-here.tsx";
import { usePageTitle } from "../../states/title.ts";
import { AccountAccessSection, type AccountAccessApi } from "./account-access.tsx";
import { ApiSettingsSection } from "./api/page.tsx";
import type { ApiSettingsApi } from "./api/page-state.ts";
import { AppearanceSection } from "./appearance.tsx";
import { GroupsSection } from "./groups.tsx";
import type { McpApi } from "./mcp-changes.ts";
import { McpServersSection } from "./mcp-servers.tsx";
import { McpSignInsSection } from "./mcp-sign-ins.tsx";
import { PeopleSection, type PeopleApi } from "./people.tsx";
import { ProfileSection, type ProfileApi } from "./profile.tsx";
import { AllRoutinesSection } from "./routines.tsx";
import { StackSection, type StackApi } from "./stack.tsx";
import { AllTokensSection, TokensSection, type TokenApi } from "./tokens.tsx";
import { UsageSection, type UsageApi } from "./usage.tsx";

type SettingsApi = ProfileApi &
  TokenApi &
  AccountAccessApi &
  UsageApi &
  RoutineTableApi &
  PeopleApi &
  StackApi &
  ApiSettingsApi &
  McpApi;

interface PanelProps {
  readonly session: Session;
  readonly api: SettingsApi;
}

const PANELS: Readonly<Record<SettingsSectionId, (props: PanelProps) => ReactNode>> = {
  profile: ProfileSection,
  appearance: AppearanceSection,
  tokens: ({ api, session }) => <TokensSection api={api} admin={session.admin} />,
  devices: ({ api, session }) => <AccountAccessSection api={api} admin={session.admin} />,
  mcp: McpSignInsSection,
  people: PeopleSection,
  groups: GroupsSection,
  api: ApiSettingsSection,
  "all-tokens": AllTokensSection,
  "all-devices": ({ api }) => <AccountAccessSection api={api} admin everyone />,
  "all-routines": AllRoutinesSection,
  "mcp-servers": McpServersSection,
  usage: UsageSection,
  stack: StackSection,
};

interface SettingsPageProps {
  readonly section?: string | undefined;
  readonly session: Session;
  readonly api?: SettingsApi;
}

export function SettingsPage({
  section = "profile",
  session,
  api = serverApi,
}: SettingsPageProps): ReactNode {
  const sections = SETTINGS_SECTIONS.filter(({ offered }) => offered(session));
  const found = sections.find(({ id }) => id === section);
  usePageTitle(found === undefined ? "Settings" : `${found.label} · Settings`);
  const half = (heading: string, which: SettingsSectionMeta["half"]) => {
    const entries = sections
      .filter((each) => each.half === which)
      .map(({ id, label, icon }) => ({
        href: `/settings/${id}`,
        here: id === section,
        label,
        icon,
      }));
    return entries.length === 0 ? [] : [{ heading, entries }];
  };
  const Panel = found === undefined ? NotHereInSettings : PANELS[found.id];
  return (
    <main className="mx-auto grid w-full max-w-[1200px] items-start gap-8 px-6 pt-8 pb-16 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div className="flex flex-col gap-5">
        <h1 className="px-2.5 text-display font-bold tracking-tight text-foreground">Settings</h1>
        <Rail
          label="Settings"
          className="gap-6"
          sections={[...half("Your account", "account"), ...half("Workspace", "workspace")]}
        />
      </div>
      <div className="min-w-0 pt-1">
        <Panel session={session} api={api} />
      </div>
    </main>
  );
}

/** A section that doesn't exist, or that this person can't open. Both look the same. */
function NotHereInSettings(): ReactNode {
  return (
    <div className="pt-16">
      <NotHere
        level={2}
        reason="The link may be old, or the page isn’t open to you."
        action={{ label: "Go to your profile", href: "/settings/profile" }}
      />
    </div>
  );
}
