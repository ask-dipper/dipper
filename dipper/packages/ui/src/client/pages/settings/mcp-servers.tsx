// MCP servers, where developers and admins add the outside servers the chat can use, save their
// keys, and set what their tools may do for everyone (concept/mcp-servers.md).
import { listed, type McpServerList, type McpServerView } from "@dipper/core/browser";
import { KeyRoundIcon, PencilLineIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../../vendor/shadcn/dropdown-menu.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { MENU_ITEM, MoreMenu } from "../../components/more-menu.tsx";
import { useClock, type Clock } from "../../data/clock.ts";
import { dayOf } from "../../data/when.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { useEditedUses, useMcpServers, type McpApi, type PatchServer } from "./mcp-changes.ts";
import { AddServer, EditServer } from "./mcp-server-form.tsx";
import { McpServerRow, Unreachable } from "./mcp-server-row.tsx";
import { SaveSecret, secretName } from "./mcp-secret.tsx";
import { Section, SettingsPanel } from "./parts.tsx";
import { useWording } from "../../wording/level.tsx";
import { SETTINGS } from "../../wording/settings.ts";

/** The dialog that is open, and where the keyboard goes when it closes. */
type Open =
  | { readonly kind: "add" }
  | {
      readonly kind: "edit" | "secret" | "forget" | "remove";
      readonly server: string;
      readonly back: RefObject<HTMLElement | null>;
    };

export function McpServersSection({ api }: { readonly api: McpApi }): ReactNode {
  const { load, reload, patch } = useMcpServers(api);
  const clock = useClock(api);
  const [open, setOpen] = useState<Open>();
  const adding = useRef<HTMLButtonElement>(null);
  return (
    <SettingsPanel
      title="MCP servers"
      intro={
        <>
          Services outside Dipper whose tools the chat can use. What you allow here is the limit for
          everyone, in every chat and routine. People sign in for themselves in{" "}
          <Link href="/settings/mcp" className="text-brand-strong hover:underline">
            MCP sign-ins
          </Link>
          .
        </>
      }
      action={
        <Button
          ref={adding}
          size="sm"
          disabled={load.state !== "loaded"}
          onClick={() => {
            setOpen({ kind: "add" });
          }}
        >
          <PlusIcon aria-hidden="true" />
          Add server
        </Button>
      }
    >
      <Section title="Servers">
        <Loaded load={load}>
          {(list) => (
            <>
              <Servers
                list={list}
                api={api}
                clock={clock}
                onOpen={setOpen}
                onChanged={reload}
                patch={patch}
              />
              <Dialogs
                open={open}
                list={list}
                api={api}
                adding={adding}
                onOpen={setOpen}
                onChanged={reload}
              />
            </>
          )}
        </Loaded>
      </Section>
    </SettingsPanel>
  );
}

interface ServersProps {
  readonly list: McpServerList;
  readonly api: McpApi;
  readonly clock: Clock | undefined;
  readonly onOpen: (open: Open | undefined) => void;
  readonly onChanged: () => void;
  readonly patch: PatchServer;
}

function Servers({ list: { servers }, ...props }: ServersProps): ReactNode {
  const say = useWording(SETTINGS);
  if (servers.length === 0) {
    return <p className="px-5 py-6 text-body text-fg-3">{say("noServers")}</p>;
  }
  return (
    <>
      <Unreachable servers={servers} />
      <ul className="divide-y">
        {servers.map((server) => (
          <WorkspaceServer key={server.id} server={server} {...props} />
        ))}
      </ul>
    </>
  );
}

/** Which other servers have the same client, since its secret is saved or removed for all of them. */
function sharedNote({ setup }: McpServerView): string {
  const { sharedWith = [] } = setup ?? {};
  return sharedWith.length === 0 ? "" : `. Same client as ${listed(sharedWith)}`;
}

/** Who it is for, once someone narrowed that with connection.share. */
function usersNote({ users }: McpServerView): string {
  const named = [...(users?.groups ?? []), ...(users?.people ?? [])];
  return users === undefined ? "" : `. Only for ${listed([...named, "developers", "admins"])}`;
}

function noteOf(server: McpServerView, clock: Clock | undefined): string {
  const secret = server.setup?.secret;
  const saved =
    secret === undefined || clock === undefined
      ? ""
      : `, saved by ${secret.by} on ${dayOf(secret.at, clock.now, clock.timezone)}`;
  switch (server.signIn) {
    case "person":
      return `Each person signs in${saved === "" ? "" : `. Client secret${saved}`}${sharedNote(server)}`;
    case "key":
      return `One shared key${saved}`;
    case "none":
      return "No sign-in";
  }
}

/** What stands between the server and its tools, where the admin can put it right here. */
function missingFrom(server: McpServerView): {
  words: string;
  label?: string;
  kind?: "edit" | "secret";
} {
  const { state } = server.status;
  if (state === "needs_key") {
    const words = "Save the shared key to see this server’s tools.";
    return { words, label: "Save key", kind: "secret" };
  }
  if (state !== "needs_client") {
    return { words: "Dipper can’t reach this server’s tools." };
  }
  if (server.setup?.usesSignInClient === true) {
    const words = "People sign in to Dipper with this client. Google wants another for AI agents.";
    return { words, label: "Change client ID", kind: "edit" };
  }
  return server.setup?.clientId === undefined
    ? { words: "Add the client ID you registered first.", label: "Add client ID", kind: "edit" }
    : { words: "Save the client secret first.", label: "Save client secret", kind: "secret" };
}

function WorkspaceServer({
  server,
  api,
  clock,
  onOpen,
  onChanged,
  patch,
}: Omit<ServersProps, "list"> & { readonly server: McpServerView }): ReactNode {
  const back = useRef<HTMLButtonElement>(null);
  const edited = useEditedUses(server.limits, {
    save: async (change) => api.setMcpLimit(server.id, change),
    keep: (edit) => {
      patch(server.id, (now) => ({ ...now, limits: edit(now.limits) }));
    },
    onSettled: onChanged,
  });
  const missing = missingFrom(server);
  const { kind, label } = missing;
  return (
    <McpServerRow
      server={server}
      page="mcp-servers"
      api={api}
      note={`${noteOf(server, clock)}${usersNote(server)}`}
      missing={missing.words}
      edited={edited}
      fix={
        kind === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={`${label ?? ""} for ${server.title}`}
            onClick={() => {
              onOpen({ kind, server: server.id, back });
            }}
          >
            {label}
          </Button>
        )
      }
      actions={<ServerMenu server={server} back={back} onOpen={onOpen} />}
    />
  );
}

function ServerMenu({
  server,
  back,
  onOpen,
}: {
  readonly server: McpServerView;
  readonly back: RefObject<HTMLButtonElement | null>;
  readonly onOpen: (open: Open) => void;
}): ReactNode {
  const secret = secretName(server);
  const saved = server.setup?.secret !== undefined;
  const item = (kind: Exclude<Open["kind"], "add">, icon: ReactNode, words: string) => (
    <DropdownMenuItem
      className={MENU_ITEM}
      variant={kind === "remove" || kind === "forget" ? "destructive" : "default"}
      onSelect={() => {
        onOpen({ kind, server: server.id, back });
      }}
    >
      {icon}
      {words}
    </DropdownMenuItem>
  );
  return (
    <MoreMenu label={`More for ${server.title}`} triggerRef={back} menuClassName="w-56">
      {item("edit", <PencilLineIcon className="size-4" />, "Edit…")}
      {secret === undefined
        ? null
        : item(
            "secret",
            <KeyRoundIcon className="size-4" />,
            `${saved ? "Replace" : "Save"} ${secret}…`,
          )}
      {secret !== undefined && saved
        ? item("forget", <Trash2Icon className="size-4" />, `Remove ${secret}…`)
        : null}
      {item("remove", <Trash2Icon className="size-4" />, "Remove server…")}
    </MoreMenu>
  );
}

interface DialogsProps {
  readonly open: Open | undefined;
  readonly list: McpServerList;
  readonly api: McpApi;
  readonly adding: RefObject<HTMLButtonElement | null>;
  readonly onOpen: (open: Open | undefined) => void;
  readonly onChanged: () => void;
}

function Dialogs({ open, list, api, adding, onOpen, onChanged }: DialogsProps): ReactNode {
  // A server just added opens its secret's dialog, which waits here until the list has it.
  const [next, setNext] = useState<string>();
  const close = (): void => {
    onOpen(undefined);
    setNext(undefined);
  };
  if (open?.kind === "add") {
    return (
      <AddServer
        api={api}
        list={list}
        returnFocusTo={adding}
        onAdded={(id, needsSecret) => {
          setNext(needsSecret ? id : undefined);
          onChanged();
        }}
        onClose={() => {
          onOpen(undefined);
        }}
      />
    );
  }
  const { kind, back } = open ?? { kind: "secret" as const, back: adding };
  const server = list.servers.find(({ id }) => id === (open?.server ?? next));
  return server === undefined ? null : (
    <ServerDialog
      kind={kind}
      server={server}
      list={list}
      api={api}
      returnFocusTo={back}
      onChanged={onChanged}
      onClose={close}
    />
  );
}

function forgetText({ title, setup }: McpServerView): string {
  const { sharedWith = [] } = setup ?? {};
  return sharedWith.length === 0
    ? "The chat can’t use this server’s tools until someone saves a new one."
    : `${listed([title, ...sharedWith])} share it. People can’t sign in to them, or stay signed in for long, until someone saves a new one.`;
}

function removeText({ title, setup }: McpServerView): string {
  const { sharedWith = [] } = setup ?? {};
  const also =
    sharedWith.length === 0 || setup?.secret === undefined
      ? "Dipper also deletes its key, everyone’s sign-ins to it, and what its tools may do."
      : `Dipper also deletes everyone’s sign-ins to it, and what its tools may do. Its client secret stays, for ${listed(sharedWith)}.`;
  return `The chat can’t use it any more. ${also} Nothing changes in ${title} itself.`;
}

interface ServerDialogProps {
  readonly kind: Exclude<Open["kind"], "add">;
  readonly server: McpServerView;
  readonly list: McpServerList;
  readonly api: McpApi;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

function ServerDialog({ kind, list, ...props }: ServerDialogProps): ReactNode {
  const { server, api, onChanged, returnFocusTo, onClose } = props;
  const name = secretName(server) ?? "key";
  switch (kind) {
    case "edit":
      return <EditServer list={list} {...props} />;
    case "secret":
      return <SaveSecret name={name} {...props} />;
    case "forget":
      return (
        <ActionDialog
          title={`Remove the ${name} for ${server.title}?`}
          description={forgetText(server)}
          submit={{ label: `Remove ${name}`, busy: "Removing…" }}
          destructive
          onSubmit={async () => api.removeMcpSecret(server.id).then(onChanged)}
          returnFocusTo={returnFocusTo}
          onClose={onClose}
        />
      );
    case "remove":
      return (
        <ActionDialog
          title={`Remove ${server.title}?`}
          description={removeText(server)}
          submit={{ label: `Remove ${server.title}`, busy: "Removing…" }}
          destructive
          onSubmit={async () => api.removeMcpServer(server.id).then(onChanged)}
          returnFocusTo={returnFocusTo}
          onClose={onClose}
        />
      );
  }
}
