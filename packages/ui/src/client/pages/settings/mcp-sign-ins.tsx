// MCP sign-ins, where everyone signs in to the workspace's MCP servers as themselves and may
// tighten what the servers' tools do in their own chats and routines (concept/mcp-servers.md).
import { changedUses, type McpServerView } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { useAction } from "../../data/action.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { dayOf } from "../../data/when.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { useEditedUses, useMcpServers, type McpApi, type PatchServer } from "./mcp-changes.ts";
import { McpServerRow, SignInButton, Unreachable } from "./mcp-server-row.tsx";
import { PanelHeader, Section } from "./parts.tsx";

export function McpSignInsSection({ api }: { readonly api: McpApi }): ReactNode {
  const { load, reload, patch } = useMcpServers(api);
  const clock = useClock(api);
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="MCP sign-ins"
        intro="The chat can use tools from these services as you, once you sign in. Your settings hold in your own chats and routines, and can only be stricter than the workspace’s."
      />
      <Section title="Servers">
        <Loaded load={load}>
          {({ servers }) =>
            servers.length === 0 ? (
              <p className="px-5 py-6 text-[13.5px] text-fg-3">
                The workspace has no MCP servers yet. A developer or an admin can add one.
              </p>
            ) : (
              <>
                <Unreachable servers={servers} />
                <ul className="divide-y">
                  {servers.map((server) => (
                    <OwnServer
                      key={server.id}
                      server={server}
                      api={api}
                      clock={clock}
                      onChanged={reload}
                      patch={patch}
                    />
                  ))}
                </ul>
              </>
            )
          }
        </Loaded>
      </Section>
    </div>
  );
}

function noteOf({ signIn, status }: McpServerView, clock: Clock | undefined): string {
  if (signIn === "key") {
    return "Uses the workspace’s shared key";
  }
  if (signIn === "none") {
    return "Needs no sign-in";
  }
  return status.since === undefined || clock === undefined
    ? "You sign in as yourself"
    : `You signed in on ${dayOf(status.since, clock.now, clock.timezone)}`;
}

/** What to do before the server can be used, where the person can't do it themselves. */
const MISSING: Readonly<Partial<Record<McpServerView["status"]["state"], string>>> = {
  needs_key: "A developer or an admin has to save this server’s key first.",
  needs_client: "A developer or an admin has to finish setting this server up first.",
  unavailable: "Dipper can’t reach this server’s tools.",
};

function OwnServer({
  server,
  api,
  clock,
  onChanged,
  patch,
}: {
  readonly server: McpServerView;
  readonly api: McpApi;
  readonly clock: Clock | undefined;
  readonly onChanged: () => void;
  readonly patch: PatchServer;
}): ReactNode {
  const { state } = server.status;
  const edited = useEditedUses(server.mine, {
    save: async (change) => api.setMcpChoice(server.id, change),
    onSaved: (change) => {
      patch(server.id, (now) => ({ ...now, mine: changedUses(now.mine, change) }));
    },
    onSettled: onChanged,
  });
  const signedIn = server.signIn === "person" && state === "ready";
  return (
    <McpServerRow
      server={server}
      page="mcp"
      api={api}
      note={noteOf(server, clock)}
      missing={MISSING[state] ?? ""}
      edited={edited}
      limits={server.limits}
      actions={
        <>
          {signedIn ? <SignOutButton server={server} api={api} onSignedOut={onChanged} /> : null}
          {state === "sign_in" ? <SignInButton server={server} page="mcp" api={api} /> : null}
        </>
      }
    />
  );
}

/** Dipper forgets the sign-in. Signing in again undoes it, so nothing asks first. */
function SignOutButton({
  server,
  api,
  onSignedOut,
}: {
  readonly server: McpServerView;
  readonly api: McpApi;
  readonly onSignedOut: () => void;
}): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={`Sign out of ${server.title}`}
        title={`Dipper forgets your sign-in. To end it at ${server.title} too, remove Dipper from the apps in your account there.`}
        onClick={() => {
          run(async () => api.signOutOfMcp(server.id).then(onSignedOut));
        }}
      >
        {busy ? "Signing out…" : "Sign out"}
      </Button>
      <Problem text={problem} />
    </>
  );
}
