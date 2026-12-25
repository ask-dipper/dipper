// Apps and devices (concept/settings.md): the apps a person let act as them, and the browsers and
// CLIs they are signed in on, each with a button that ends it. Admins get the same for everyone.
import type { ConnectionInfo, SessionInfo } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { TableCell, TableRow } from "../../../vendor/shadcn/table.tsx";
import type { Api } from "../../api.ts";
import { ActionTable } from "../../components/action-table.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { useClock, type Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { dayOf } from "../../data/when.ts";
import { Link } from "../../navigation/router.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { Section, SettingsPanel } from "./parts.tsx";

export type AccountAccessApi = Pick<
  Api,
  "listConnections" | "revokeConnection" | "listSessions" | "revokeSession" | "calendar"
>;

interface AccountAccessProps {
  readonly api: AccountAccessApi;
  readonly admin: boolean;
  /** Shows every person's, for an admin, in place of the person's own. */
  readonly everyone?: boolean;
}

export function AccountAccessSection({
  api,
  admin,
  everyone = false,
}: AccountAccessProps): ReactNode {
  const connections = useLoad(
    useCallback(async () => api.listConnections(everyone), [api, everyone]),
  );
  const sessions = useLoad(useCallback(async () => api.listSessions(everyone), [api, everyone]));
  const clock = useClock(api);
  return (
    <SettingsPanel
      title={everyone ? "All apps and devices" : "Apps and devices"}
      intro={everyone ? EVERYONES : <YoursIntro admin={admin} />}
    >
      <Section title="Connected apps">
        <Loaded load={connections}>
          {(rows) => <AppTable api={api} rows={rows} owners={everyone} clock={clock} />}
        </Loaded>
      </Section>
      <Section title="Signed-in devices">
        <Loaded load={sessions}>
          {(rows) => <DeviceTable api={api} rows={rows} owners={everyone} clock={clock} />}
        </Loaded>
      </Section>
    </SettingsPanel>
  );
}

const EVERYONES =
  "The apps that act as each person, and where each person is signed in. To keep someone out, remove them on People.";

function YoursIntro({ admin }: { readonly admin: boolean }): ReactNode {
  return (
    <>
      The apps you let act as you, such as Claude, and where you’re signed in. Ending one works at
      once.
      {admin ? (
        <>
          {" "}
          <Link href="/settings/all-devices" className="text-brand-strong hover:underline">
            Everyone’s apps and devices
          </Link>
        </>
      ) : null}
    </>
  );
}

interface TableProps<T> {
  readonly api: AccountAccessApi;
  readonly rows: readonly T[];
  readonly owners: boolean;
  readonly clock: Clock | undefined;
}

/** The rows still there, after the ones ended on this page. ConfirmRemove shows a failure. */
function useEnded<T extends { readonly id: string }>(
  rows: readonly T[],
  end: (id: string) => Promise<void>,
) {
  const [ended, setEnded] = useState<ReadonlySet<string>>(new Set());
  return {
    shown: rows.filter(({ id }) => !ended.has(id)),
    endRow: async (id: string) => {
      await end(id);
      setEnded((now) => new Set([...now, id]));
    },
  };
}

/** What an app may do, in the consent page's words. */
function permission(scopes: readonly string[]): string {
  if (!scopes.includes("write")) {
    return "Read only";
  }
  return scopes.includes("developer") ? "Read, change apps and the data stack" : "Read and change";
}

function AppTable({ api, rows, owners, clock }: TableProps<ConnectionInfo>): ReactNode {
  const { shown, endRow } = useEnded(rows, api.revokeConnection);
  if (clock === undefined) {
    return null;
  }
  const { now, timezone } = clock;
  return (
    <ActionTable
      headings={["App", ...(owners ? ["Owner"] : []), "Can", "Allowed", "Last active"]}
      problem={undefined}
      empty={shown.length === 0 ? "No apps are connected." : undefined}
    >
      {shown.map(({ id, app, site, owner, scopes, grantedAt, lastUsedAt }) => (
        <TableRow key={id}>
          <TableCell>
            <span className="font-medium">{app}</span>
            {app === site ? null : <span className="block text-caption text-fg-3">{site}</span>}
          </TableCell>
          {owners ? <TableCell>{owner}</TableCell> : null}
          <TableCell>{permission(scopes)}</TableCell>
          <TableCell>{dayOf(grantedAt, now, timezone)}</TableCell>
          <TableCell>
            {lastUsedAt === null ? "Not known" : dayOf(lastUsedAt, now, timezone)}
          </TableCell>
          <TableCell className="text-right">
            <ConfirmRemove
              name={owners ? `${app} for ${owner}` : app}
              action="Disconnect"
              onConfirm={async () => endRow(id)}
            />
          </TableCell>
        </TableRow>
      ))}
    </ActionTable>
  );
}

function DeviceTable({ api, rows, owners, clock }: TableProps<SessionInfo>): ReactNode {
  const { shown, endRow } = useEnded(rows, api.revokeSession);
  if (clock === undefined) {
    return null;
  }
  const { now, timezone } = clock;
  return (
    <ActionTable
      headings={["Device", ...(owners ? ["Owner"] : []), "Signed in", "Last used"]}
      problem={undefined}
      empty={shown.length === 0 ? "Nobody is signed in." : undefined}
    >
      {shown.map(({ id, device, write, owner, signedInAt, lastUsedAt, current }) => (
        <TableRow key={id}>
          <TableCell>
            <span className="font-medium">{device}</span>
            {write ? null : <span className="block text-caption text-fg-3">Read only</span>}
          </TableCell>
          {owners ? <TableCell>{owner}</TableCell> : null}
          <TableCell>{dayOf(signedInAt, now, timezone)}</TableCell>
          <TableCell>{dayOf(lastUsedAt, now, timezone)}</TableCell>
          <TableCell className="text-right">
            {current ? (
              <span className="text-caption text-fg-3">This device</span>
            ) : (
              <ConfirmRemove
                name={owners ? `${owner} on ${device}` : device}
                action="Sign out"
                onConfirm={async () => endRow(id)}
              />
            )}
          </TableCell>
        </TableRow>
      ))}
    </ActionTable>
  );
}
