// The avatar and its menu (concept/interface.md, "Avatar menu"): who is viewing, with their name
// above the email when they signed in with one, the pages that aren't apps, Docs, Light, Dark, or
// System, and Sign out. Routines joins the menu when its page ships. Tokens are under Settings.
import { topPage, type TopPageId } from "@dipper/core/browser";
import {
  CircleHelpIcon,
  DatabaseIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../api.ts";
import { canBrowseData } from "../data/person.ts";
import { Avatar } from "../components/avatar.tsx";
import { errorMessage } from "../data/load.ts";
import { MODES, useMode, type Mode } from "../theme/mode.ts";
import { finishSignOut } from "../browser/session.ts";
import { useAction } from "../data/action.ts";
import { PAGE_ICONS } from "../navigation/pages.ts";
import { Link } from "../navigation/router.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";

const AVATAR_PAGES: readonly TopPageId[] = [
  "metrics",
  "data-health",
  "context",
  "context-health",
  "alerts",
  "settings",
];

const MODE_NAMES: Readonly<Record<Mode, string>> = {
  light: "Light",
  dark: "Dark",
  system: "System",
};
const MODE_ICONS: Readonly<Record<Mode, LucideIcon>> = {
  light: SunIcon,
  dark: MoonIcon,
  system: MonitorIcon,
};

function PageItem({
  href,
  icon: Icon,
  children,
}: {
  href: string;
  icon: LucideIcon;
  children: string;
}) {
  return (
    <DropdownMenuItem asChild className={MENU_ITEM}>
      <Link href={href}>
        <Icon />
        {children}
      </Link>
    </DropdownMenuItem>
  );
}

function ModeChoice(): ReactNode {
  const [mode, setMode] = useMode();
  return (
    <DropdownMenuRadioGroup
      aria-label="Mode"
      value={mode}
      onValueChange={(value) => {
        setMode(MODES.find((known) => known === value) ?? "system");
      }}
    >
      {MODES.map((choice) => {
        const Icon = MODE_ICONS[choice];
        return (
          <DropdownMenuRadioItem key={choice} value={choice} className={cn(MENU_ITEM, "pr-8")}>
            <Icon aria-hidden />
            {MODE_NAMES[choice]}
          </DropdownMenuRadioItem>
        );
      })}
    </DropdownMenuRadioGroup>
  );
}

/** The pages the menu opens. Data is there only for the developers and admins who may open it. */
function Pages({ session }: { session: Session }): ReactNode {
  return (
    <>
      {canBrowseData(session) ? (
        <PageItem href="/data" icon={DatabaseIcon}>
          Data
        </PageItem>
      ) : null}
      {AVATAR_PAGES.map((id) => {
        const page = topPage(id);
        return (
          <PageItem key={id} href={page.path} icon={PAGE_ICONS[id]}>
            {page.title}
          </PageItem>
        );
      })}
    </>
  );
}

interface AvatarMenuProps {
  readonly session: Session;
  readonly api: Pick<Api, "signOut">;
}

function useSignOut(api: AvatarMenuProps["api"]) {
  const { busy, problem, run } = useAction({
    message: (error) => `Couldn’t sign out. ${errorMessage(error)}`,
  });
  const signOut = (): void => {
    run(async () => {
      await api.signOut();
      finishSignOut();
    });
  };
  return { signOut, busy, problem };
}

export function AvatarMenu({ session, api }: AvatarMenuProps): ReactNode {
  const { current, signedIn, name, image } = session;
  const { signOut, busy, problem } = useSignOut(api);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={current === null ? "Account" : `Account: ${current}`}
          className="ml-1 flex size-8 shrink-0 items-center justify-center rounded-full"
        >
          <Avatar email={current} name={name} image={image} size={32} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className={MENU}>
          <DropdownMenuLabel className="flex flex-col px-2.5 pt-1.5 pb-2">
            {name === undefined ? null : (
              <span className="truncate text-[13.5px] font-semibold">{name}</span>
            )}
            <span
              className={
                name === undefined
                  ? "truncate text-[13.5px] font-semibold"
                  : "truncate text-[12.5px] font-normal text-fg-3"
              }
            >
              {current ?? "Nobody picked"}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <Pages session={session} />
          {/* The docs site this server ships (concept/guide.md), outside the app's own pages. */}
          <DropdownMenuItem asChild className={MENU_ITEM}>
            <a href="/docs/" target="_blank" rel="noreferrer">
              <CircleHelpIcon />
              Docs
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <ModeChoice />
          {signedIn ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className={MENU_ITEM} disabled={busy} onSelect={signOut}>
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {problem === undefined ? null : (
        <p
          role="alert"
          className="fixed inset-x-4 bottom-6 z-50 mx-auto w-fit rounded-control bg-bad-bg px-4 py-2 text-sm text-bad"
        >
          {problem}
        </p>
      )}
    </>
  );
}
