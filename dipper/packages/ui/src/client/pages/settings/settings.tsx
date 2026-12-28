// Settings (concept/settings.md): Your account for everyone and, for admins and developers, Workspace, in a left
// list. `section` is the part of the address after /settings/, and /settings opens Profile. An
// address the list doesn't offer this person shows that the page isn't here, inside Settings.
import {
  RepeatIcon,
  CircleUserIcon,
  GaugeIcon,
  KeyRoundIcon,
  MonitorSmartphoneIcon,
  LogInIcon,
  PaletteIcon,
  PlugIcon,
  PlugZapIcon,
  ServerIcon,
  TagsIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { api as serverApi, type Session } from "../../api.ts";
import { Rail } from "../../components/rail.tsx";
import { NotHere } from "../../states/not-here.tsx";
import { usePageTitle } from "../../states/title.ts";
import { AccountAccessSection, type AccountAccessApi } from "./account-access.tsx";
import { AllRoutinesSection } from "./routines.tsx";
import { ApiSettingsSection } from "./api/page.tsx";
import type { ApiSettingsApi } from "./api/page-state.ts";
import { AppearanceSection } from "./appearance.tsx";
import type { RoutineTableApi } from "../../routines/table.tsx";
import { GroupsSection } from "./groups.tsx";
import { McpServersSection } from "./mcp-servers.tsx";
import { McpSignInsSection } from "./mcp-sign-ins.tsx";
import type { McpApi } from "./mcp-changes.ts";
import { PeopleSection, type PeopleApi } from "./people.tsx";
import { ProfileSection, type ProfileApi } from "./profile.tsx";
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

interface SettingsSection {
  /** The part of the address after /settings/. */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly half: "account" | "workspace";
  readonly offered: (session: Session) => boolean;
  readonly Panel: (props: PanelProps) => ReactNode;
}

// Tokens, connected apps, and sign-ins belong to the signed-in person, not someone picked in development.
const own = (session: Session): boolean => session.signedIn && !session.picked;
const admin = (session: Session): boolean => session.admin;
const manager = (session: Session): boolean => session.admin || session.role === "developer";
const stackViewer = (session: Session): boolean => manager(session) || session.support === true;

const SECTIONS: readonly SettingsSection[] = [
  {
    id: "profile",
    label: "Profile",
    icon: CircleUserIcon,
    half: "account",
    offered: () => true,
    Panel: ProfileSection,
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: PaletteIcon,
    half: "account",
    offered: () => true,
    Panel: AppearanceSection,
  },
  {
    id: "tokens",
    label: "Tokens",
    icon: KeyRoundIcon,
    half: "account",
    offered: own,
    Panel: ({ api, session }) => <TokensSection api={api} admin={session.admin} />,
  },
  {
    id: "devices",
    label: "Apps and devices",
    icon: MonitorSmartphoneIcon,
    half: "account",
    offered: own,
    Panel: ({ api, session }) => <AccountAccessSection api={api} admin={session.admin} />,
  },
  {
    id: "mcp",
    label: "MCP sign-ins",
    icon: LogInIcon,
    half: "account",
    offered: () => true,
    Panel: McpSignInsSection,
  },
  {
    id: "people",
    label: "People",
    icon: UsersIcon,
    half: "workspace",
    offered: admin,
    Panel: PeopleSection,
  },
  {
    id: "groups",
    label: "Groups and scopes",
    icon: TagsIcon,
    half: "workspace",
    offered: admin,
    Panel: GroupsSection,
  },
  {
    id: "api",
    label: "AI and API keys",
    icon: PlugZapIcon,
    half: "workspace",
    offered: admin,
    Panel: ApiSettingsSection,
  },
  {
    id: "all-tokens",
    label: "All tokens",
    icon: KeyRoundIcon,
    half: "workspace",
    offered: (session) => admin(session) && own(session),
    Panel: AllTokensSection,
  },
  {
    id: "all-devices",
    label: "All apps and devices",
    icon: MonitorSmartphoneIcon,
    half: "workspace",
    offered: (session) => admin(session) && own(session),
    Panel: ({ api }) => <AccountAccessSection api={api} admin everyone />,
  },
  {
    id: "all-routines",
    label: "All routines",
    icon: RepeatIcon,
    half: "workspace",
    offered: admin,
    Panel: AllRoutinesSection,
  },
  {
    id: "mcp-servers",
    label: "MCP servers",
    icon: PlugIcon,
    half: "workspace",
    offered: manager,
    Panel: McpServersSection,
  },
  {
    id: "usage",
    label: "Usage",
    icon: GaugeIcon,
    half: "workspace",
    offered: admin,
    Panel: UsageSection,
  },
  {
    id: "stack",
    label: "Stack",
    icon: ServerIcon,
    half: "workspace",
    offered: stackViewer,
    Panel: StackSection,
  },
];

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
  const sections = SECTIONS.filter(({ offered }) => offered(session));
  const found = sections.find(({ id }) => id === section);
  usePageTitle(found === undefined ? "Settings" : `${found.label} · Settings`);
  const half = (heading: string, which: SettingsSection["half"]) => {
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
  const Panel = found?.Panel ?? NotHereInSettings;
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
