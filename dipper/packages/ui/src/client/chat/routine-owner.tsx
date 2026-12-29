// Whose a routine is, in its header: the person's own, or the workspace's
// (concept/routines.md#a-routine-the-workspace-owns), with what it may see and do there, whose
// sign-ins it reads with, and the ways to change each.
import type { McpServerView, RoutineView, Whoami } from "@dipper/core/browser";
import { Building2Icon, UserIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { Tag } from "../components/tag.tsx";
import { useAction } from "../data/action.ts";
import { useLoad } from "../data/load.ts";
import { ROLE_NAMES } from "../data/person.ts";
import { Loaded } from "../states/loaded.tsx";
import { Problem } from "../states/problem.tsx";
import type { ChatApi } from "./chat-api.ts";
import {
  AccessDialog,
  LendDialog,
  TakeDialog,
  type Keeping,
  type RoutineOwnership,
} from "./routine-dialogs.tsx";

export type { RoutineOwnership };

/** What the menu asks once it opens. */
export type RoutineOwnerApi = Pick<ChatApi, "whoami" | "listMcpServers">;

type Workspace = NonNullable<RoutineView["workspace"]>;

type Asking =
  { readonly kind: "access" | "take" } | { readonly kind: "lend"; readonly server: McpServerView };

interface OwnerProps {
  readonly api: RoutineOwnerApi;
  readonly routine: RoutineView;
  readonly controller: RoutineOwnership;
  readonly variant?: "compact" | "button";
}

function OwnerTrigger({
  shared,
  variant,
}: {
  readonly shared: boolean;
  readonly variant: "compact" | "button";
}): ReactNode {
  const Icon = shared ? Building2Icon : UserIcon;
  const label = shared ? "Owned by the workspace" : "Owned by you";
  return (
    <PopoverTrigger asChild>
      {variant === "button" ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={label}
          title="Who it belongs to"
        >
          <Icon />
          <span>{shared ? "Workspace" : "Yours"}</span>
        </Button>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size={shared ? "xs" : "icon-xs"}
          aria-label={label}
          title="Who it belongs to"
          className="text-fg-2"
        >
          <Icon />
          {shared ? <span className="@max-[21rem]/routine-bar:hidden">Workspace</span> : null}
        </Button>
      )}
    </PopoverTrigger>
  );
}

export function RoutineOwner({
  api,
  routine,
  controller,
  variant = "compact",
}: OwnerProps): ReactNode {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<{ asking: Asking; keeping: Keeping }>();
  const shared = routine.workspace !== undefined;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <OwnerTrigger shared={shared} variant={variant} />
        <PopoverContent
          align="end"
          sideOffset={6}
          className="flex max-h-[calc(100dvh-8rem)] w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-y-auto p-0"
        >
          <Owner
            {...{ api, routine, controller }}
            onAsk={(asking, keeping) => {
              setOpen(false);
              setAsked({ asking, keeping });
            }}
          />
        </PopoverContent>
      </Popover>
      {asked === undefined ? null : (
        <Asked
          {...{ routine, controller, ...asked }}
          onClose={() => {
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

interface AskedProps extends Omit<OwnerProps, "api"> {
  readonly asking: Asking;
  readonly keeping: Keeping;
  readonly onClose: () => void;
}

function Asked({ asking, keeping, ...props }: AskedProps): ReactNode {
  switch (asking.kind) {
    case "access":
      return <AccessDialog {...props} keeping={keeping} />;
    case "take":
      return <TakeDialog {...props} />;
    case "lend":
      return <LendDialog {...props} server={asking.server} />;
  }
}

interface ContentProps extends OwnerProps {
  readonly onAsk: (asking: Asking, keeping: Keeping) => void;
}

function Owner({ api, onAsk, ...props }: ContentProps): ReactNode {
  const load = useLoad(
    useCallback(async (): Promise<Keeping> => {
      const [me, { servers }] = await Promise.all([api.whoami(), api.listMcpServers()]);
      return { me, servers };
    }, [api]),
  );
  const { workspace } = props.routine;
  return (
    <Loaded load={load}>
      {(keeping) => {
        const ask = (asking: Asking): void => {
          onAsk(asking, keeping);
        };
        return workspace === undefined ? (
          <Yours me={keeping.me} hasTask={Boolean(props.routine.task)} onAsk={ask} />
        ) : (
          <Workspaces {...props} {...{ workspace, keeping }} onAsk={ask} />
        );
      }}
    </Loaded>
  );
}

interface AskProps {
  readonly onAsk: (asking: Asking) => void;
}

function Yours({
  me,
  hasTask,
  onAsk,
}: AskProps & { readonly me: Whoami; readonly hasTask: boolean }): ReactNode {
  return (
    <div className="flex flex-col items-start gap-2.5 px-3.5 py-3">
      <p className="text-label font-semibold">This routine is yours</p>
      <p className="text-caption leading-snug text-fg-2">
        {hasTask
          ? "It runs with your access, and stops if you leave."
          : "It runs with your access and your sign-ins, and stops if you leave."}
      </p>
      {me.admin || me.role === "developer" ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onAsk({ kind: "access" });
          }}
        >
          Hand it to the workspace…
        </Button>
      ) : null}
    </div>
  );
}

const PART = "flex flex-col items-start gap-2 border-t px-3.5 py-3";
const PART_TITLE = "text-caption font-semibold text-fg-2";

interface WorkspacesProps extends AskProps {
  readonly routine: RoutineView;
  readonly controller: RoutineOwnership;
  readonly workspace: Workspace;
  readonly keeping: Keeping;
}

function Workspaces({ routine, controller, workspace, keeping, onAsk }: WorkspacesProps) {
  const { by, role, groups, scopes } = workspace;
  return (
    <>
      <div className="flex flex-col gap-1 px-3.5 py-3">
        <p className="text-label font-semibold">The workspace owns this routine</p>
        <p className="text-caption leading-snug wrap-anywhere text-fg-2">
          {by === keeping.me.email ? "You" : by} handed it over. Admins and developers with at least
          its access look after it.
        </p>
      </div>
      <div className={PART}>
        <p className={PART_TITLE}>What it may see and do</p>
        <span className="flex flex-wrap gap-1">
          <Tag tone="accent">{ROLE_NAMES[role]}</Tag>
          {[...groups, ...scopes].map((name) => (
            <Tag key={name}>{name}</Tag>
          ))}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onAsk({ kind: "access" });
          }}
        >
          Change…
        </Button>
      </div>
      {routine.task ? null : <SignIns {...{ routine, controller, workspace, keeping, onAsk }} />}
      <div className={PART}>
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2.5"
          onClick={() => {
            onAsk({ kind: "take" });
          }}
        >
          Make it yours…
        </Button>
      </div>
    </>
  );
}

/** The servers each person signs in to, and whose sign-in the routine reads each with. */
function SignIns({ routine, controller, workspace, keeping, onAsk }: WorkspacesProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  const { me } = keeping;
  const servers = keeping.servers.filter(({ signIn }) => signIn === "person");
  return servers.length === 0 ? null : (
    <div className={PART}>
      <p className={PART_TITLE}>Whose sign-ins it reads with</p>
      <ul className="flex w-full flex-col gap-2">
        {servers.map((server) => {
          const by = workspace.lent.find((each) => each.server === server.id)?.by;
          return (
            <li key={server.id} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-label font-medium">{server.title}</span>
                <span className="text-caption wrap-anywhere text-fg-3">
                  {by === undefined ? "Nobody’s" : by === me.email ? "Yours" : by}
                </span>
              </span>
              <LendButton
                {...{ server, by, busy }}
                you={me.email}
                onLend={() => {
                  onAsk({ kind: "lend", server });
                }}
                onTakeBack={() => {
                  run(async () => controller.lend(routine.id, server.id, false));
                }}
              />
            </li>
          );
        })}
      </ul>
      <Problem text={problem} />
    </div>
  );
}

interface LendButtonProps {
  readonly server: McpServerView;
  readonly by: string | undefined;
  readonly you: string;
  readonly busy: boolean;
  readonly onLend: () => void;
  readonly onTakeBack: () => void;
}

function LendButton({ server, by, you, busy, onLend, onTakeBack }: LendButtonProps): ReactNode {
  if (by === you) {
    return (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Take back your ${server.title} sign-in`}
        disabled={busy}
        onClick={onTakeBack}
      >
        Take back
      </Button>
    );
  }
  if (server.status.state !== "ready") {
    return (
      <span className="shrink-0 text-caption text-fg-3">
        {by === undefined ? "You aren’t signed in" : null}
      </span>
    );
  }
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Lend your ${server.title} sign-in`}
      disabled={busy}
      onClick={onLend}
    >
      {by === undefined ? "Lend yours…" : "Use yours…"}
    </Button>
  );
}
