// Tokens, where a person makes, sees once, and revokes their personal API tokens, and All tokens,
// where admins see and revoke everyone's (concept/settings.md). A token lets a script, or an MCP
// client such as Claude Code, read Dipper as its owner.
import type { NewToken, TokenDays, TokenInfo } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { TableCell, TableRow } from "../../../vendor/shadcn/table.tsx";
import type { Api } from "../../api.ts";
import { Loaded } from "../../states/loaded.tsx";
import { useAction } from "../../data/action.ts";
import { useClock, type Clock } from "../../data/clock.ts";
import { errorMessage, useLoad, type Change } from "../../data/load.ts";
import { dayOf } from "../../data/when.ts";
import { Choice } from "../../inputs/fields.tsx";
import { Link } from "../../navigation/router.tsx";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { ActionTable } from "../../components/action-table.tsx";
import { Problem } from "../../states/problem.tsx";
import { Section, SettingsPanel } from "./parts.tsx";
import { useWording } from "../../wording/level.tsx";
import { SETTINGS } from "../../wording/settings.ts";

export type TokenApi = Pick<Api, "listTokens" | "createToken" | "revokeToken" | "calendar">;

const DAYS: readonly TokenDays[] = [7, 30, 90];

/** The person's tokens, with a form for a new one. */
export function TokensSection({
  api,
  admin,
}: {
  readonly api: TokenApi;
  readonly admin: boolean;
}): ReactNode {
  const say = useWording(SETTINGS);
  const load = useLoad(useCallback(async () => api.listTokens(false), [api]));
  return (
    <SettingsPanel
      title="Tokens"
      intro={
        <>
          {say("tokenAbout")}
          {admin ? (
            <>
              {" "}
              <Link href="/settings/all-tokens" className="text-brand-strong hover:underline">
                Everyone&apos;s tokens
              </Link>
            </>
          ) : null}
        </>
      }
    >
      <Loaded load={load}>
        {(tokens) => <YourTokens api={api} tokens={tokens} change={load.change} />}
      </Loaded>
    </SettingsPanel>
  );
}

/** Every person's tokens, for an admin. */
export function AllTokensSection({ api }: { readonly api: TokenApi }): ReactNode {
  const say = useWording(SETTINGS);
  const load = useLoad(useCallback(async () => api.listTokens(true), [api]));
  return (
    <SettingsPanel title="All tokens" intro={say("allTokensAbout")}>
      <Section title="Everyone’s tokens">
        <Loaded load={load}>
          {(tokens) => (
            <TokenTable
              api={api}
              tokens={tokens}
              change={load.change}
              owners
              empty="Nobody has a token."
            />
          )}
        </Loaded>
      </Section>
    </SettingsPanel>
  );
}

function YourTokens({
  api,
  tokens,
  change,
}: {
  readonly api: TokenApi;
  readonly tokens: TokenInfo[];
  readonly change: Change<TokenInfo[]>;
}): ReactNode {
  const [made, setMade] = useState<NewToken>();
  // Forgotten once it is off the list, as when it is revoked.
  if (made !== undefined && !tokens.some(({ id }) => id === made.id)) {
    setMade(undefined);
  }
  return (
    <>
      <Section title="New token">
        <NewTokenForm
          api={api}
          onMade={(token) => {
            const { token: _secret, ...info } = token;
            change((now) => (now.some(({ id }) => id === info.id) ? now : [...now, info]));
            setMade(token);
          }}
        />
      </Section>
      {made === undefined ? null : <ShownOnce made={made} />}
      <Section title="Your tokens">
        <TokenTable
          api={api}
          tokens={tokens}
          change={change}
          owners={false}
          empty="You have no tokens yet."
        />
      </Section>
    </>
  );
}

function NewTokenForm({
  api,
  onMade,
}: {
  readonly api: TokenApi;
  readonly onMade: (token: NewToken) => void;
}): ReactNode {
  const [name, setName] = useState("");
  const [days, setDays] = useState<TokenDays>(30);
  const { busy, problem, run } = useAction({ again: true });
  const make = () => {
    run(async () => {
      const token = await api.createToken(name.trim(), days);
      // Keeps a name typed while this one was being made.
      setName((now) => (now === name ? "" : now));
      onMade(token);
    });
  };
  return (
    <form
      className="flex flex-col gap-3 p-5"
      onSubmit={(event) => {
        event.preventDefault();
        make();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-label font-medium">
          Name
          <Input
            className="h-8"
            value={name}
            maxLength={32}
            placeholder="Claude Code on my laptop"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        <DaysChoice value={days} onChange={setDays} />
        <Button type="submit" size="sm" disabled={busy || name.trim() === ""}>
          Make token
        </Button>
      </div>
      <Problem text={problem} />
    </form>
  );
}

function DaysChoice({
  value,
  onChange,
}: {
  readonly value: TokenDays;
  readonly onChange: (days: TokenDays) => void;
}): ReactNode {
  return (
    <label className="flex flex-col gap-1.5 text-label font-medium">
      Lasts
      <Choice
        label="Lasts"
        value={String(value)}
        options={DAYS.map((days) => ({ value: String(days), label: `${String(days)} days` }))}
        onChange={(picked) => {
          onChange(DAYS.find((days) => String(days) === picked) ?? 30);
        }}
      />
    </label>
  );
}

/** The new token, which Dipper keeps only a hash of, with the command that connects Claude Code. */
function ShownOnce({ made }: { readonly made: NewToken }): ReactNode {
  const command = `claude mcp add --transport http dipper ${window.location.origin}/mcp --header "Authorization: Bearer ${made.token}"`;
  return (
    <section
      aria-label="Your new token"
      className="flex flex-col gap-3 rounded-card border border-brand bg-card p-5"
    >
      <p className="text-body font-semibold text-foreground">
        Copy your new token now. Dipper can&apos;t show it again.
      </p>
      <code className="rounded-control bg-sunken px-3 py-2 font-mono text-label break-all">
        {made.token}
      </code>
      <p className="text-label text-fg-2">To connect Claude Code, run:</p>
      <code className="rounded-control bg-sunken px-3 py-2 font-mono text-label break-all">
        {command}
      </code>
    </section>
  );
}

/** The tokens, each with a button that revokes it. */
function TokenTable({
  api,
  tokens,
  change,
  owners,
  empty,
}: {
  readonly api: TokenApi;
  readonly tokens: TokenInfo[];
  readonly change: Change<TokenInfo[]>;
  readonly owners: boolean;
  readonly empty: string;
}): ReactNode {
  const [problem, setProblem] = useState<string>();
  const clock = useClock(api);
  const revoke = async (id: string) => {
    setProblem(undefined);
    try {
      await api.revokeToken(id);
      change((now) => now.filter((token) => token.id !== id));
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  if (clock === undefined) {
    return null;
  }
  const headings = ["Name", ...(owners ? ["Owner"] : []), "Starts with", "Expires", "Last used"];
  return (
    <ActionTable
      headings={headings}
      problem={problem}
      empty={tokens.length === 0 ? empty : undefined}
    >
      {tokens.map((token) => (
        <TokenRow key={token.id} token={token} owner={owners} clock={clock} revoke={revoke} />
      ))}
    </ActionTable>
  );
}

function TokenRow({
  token,
  owner,
  clock: { now, timezone },
  revoke,
}: {
  readonly token: TokenInfo;
  readonly owner: boolean;
  readonly clock: Clock;
  readonly revoke: (id: string) => Promise<void>;
}): ReactNode {
  return (
    <TableRow>
      <TableCell className="font-medium">{token.name}</TableCell>
      {owner ? <TableCell>{token.owner}</TableCell> : null}
      <TableCell className="font-mono">{token.start}…</TableCell>
      <TableCell>{dayOf(token.expiresAt, now, timezone)}</TableCell>
      <TableCell>
        {token.lastUsedAt === null ? "Never" : dayOf(token.lastUsedAt, now, timezone)}
      </TableCell>
      <TableCell className="text-right">
        <ConfirmRemove name={token.name} action="Revoke" onConfirm={async () => revoke(token.id)} />
      </TableCell>
    </TableRow>
  );
}
