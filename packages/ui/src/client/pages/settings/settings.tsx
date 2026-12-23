// Settings (concept/settings.md): Your account for everyone and, for admins, Workspace, in a left
// list. `section` is the part of the address after /settings/, and /settings opens Profile. An
// address the list doesn't offer this person shows that the page isn't here, inside Settings.
import {
  BellIcon,
  CircleUserIcon,
  GaugeIcon,
  KeyRoundIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  ServerIcon,
  TagsIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { api as serverApi, type Session } from "../../api.ts";
import { NotHere } from "../../states/not-here.tsx";
import { usePageTitle } from "../../states/title.ts";
import { AccountAccessSection, type AccountAccessApi } from "./account-access.tsx";
import { AllAlertsSection } from "./alerts.tsx";
import { AppearanceSection } from "./appearance.tsx";
import type { AlertApi } from "../../alerts/table.tsx";
import { GroupsSection } from "./groups.tsx";
import { SettingsNav, type SectionLink } from "./nav.tsx";
import { PeopleSection, type PeopleApi } from "./people.tsx";
import { ProfileSection, type ProfileApi } from "./profile.tsx";
import { StackSection, type StackApi } from "./stack.tsx";
import { AllTokensSection, TokensSection, type TokenApi } from "./tokens.tsx";
import { UsageSection, type UsageApi } from "./usage.tsx";

type SettingsApi = ProfileApi &
  TokenApi &
  AccountAccessApi &
  UsageApi &
  AlertApi &
  PeopleApi &
  StackApi;

interface PanelProps {
  readonly session: Session;
  readonly api: SettingsApi;
}

interface SettingsSection extends SectionLink {
  readonly offered: (session: Session) => boolean;
  readonly Panel: (props: PanelProps) => ReactNode;
}

// Tokens, connected apps, and sign-ins belong to the signed-in person, not someone picked in development.
const own = (session: Session): boolean => session.signedIn && !session.picked;
const admin = (session: Session): boolean => session.admin;
const stackViewer = (session: Session): boolean =>
  session.admin || session.role === "developer" || session.support === true;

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
    id: "all-alerts",
    label: "All alerts",
    icon: BellIcon,
    half: "workspace",
    offered: admin,
    Panel: AllAlertsSection,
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
  const Panel = found?.Panel ?? NotHereInSettings;
  return (
    <main className="mx-auto grid w-full max-w-[1200px] items-start gap-8 px-6 pt-8 pb-16 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div className="flex flex-col gap-5">
        <h1 className="px-2.5 text-[28px] font-bold tracking-tight text-foreground">Settings</h1>
        <SettingsNav sections={sections} current={found?.id} />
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
