// One MCP server in a settings list: what it is, whether this person can use it now, and its
// tools' settings, which open under it (concept/mcp-servers.md).
import type { McpPage, McpServerView } from "@dipper/core/browser";
import { useCallback, useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import { Problem } from "../../states/problem.tsx";
import { goToSignIn, type EditedUses, type McpApi } from "./mcp-changes.ts";
import { McpIcon } from "./mcp-icon.tsx";
import { Chevron, ToolSettings, type ToolRules } from "./mcp-tools.tsx";

const GOOD = "bg-good-bg text-good";
const WARNING = "bg-warning-bg text-warning";
const NEUTRAL = "bg-neutral-bg text-neutral";

const STATUS: Readonly<
  Record<McpServerView["status"]["state"], { readonly tone: string; readonly words: string }>
> = {
  ready: { tone: GOOD, words: "Ready" },
  sign_in: { tone: NEUTRAL, words: "Not signed in" },
  needs_key: { tone: WARNING, words: "Needs a key" },
  needs_client: { tone: WARNING, words: "Needs setup" },
  unavailable: { tone: WARNING, words: "Can’t be reached" },
};

function McpStatusChip({ server }: { readonly server: McpServerView }): ReactNode {
  const { tone, words } = STATUS[server.status.state];
  const signedIn = server.signIn === "person" && server.status.state === "ready";
  return <StatusChip tone={tone}>{signedIn ? "Signed in" : words}</StatusChip>;
}

/** Why no server answers, on a stack with no outbound proxy. */
export function Unreachable({
  servers,
}: {
  readonly servers: readonly McpServerView[];
}): ReactNode {
  return servers.some(({ status }) => status.state === "unavailable") ? (
    <p role="status" className="border-b px-5 py-3 text-label text-fg-2">
      Dipper can’t reach MCP servers here, because this stack has no outbound proxy, the only way
      out to them. Whoever runs the stack can add one. What you set here is kept until then.
    </p>
  ) : null;
}

export function SignInButton({
  server,
  page,
  api,
}: {
  readonly server: McpServerView;
  readonly page: McpPage;
  readonly api: McpApi;
}): ReactNode {
  const { busy, problem, run } = useAction();
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={`Sign in to ${server.title}`}
        onClick={() => {
          run(async () => goToSignIn(api, server.id, page));
        }}
      >
        {busy ? "Opening…" : "Sign in"}
      </Button>
      <Problem text={problem} />
    </>
  );
}

interface McpServerRowProps {
  readonly server: McpServerView;
  readonly page: McpPage;
  readonly api: McpApi;
  /** A line on how people sign in, or since when. */
  readonly note: ReactNode;
  /** The button that puts right what is missing, before Tools, so Tools lines up in every row. */
  readonly fix?: ReactNode;
  /** The buttons after Tools. */
  readonly actions: ReactNode;
  /** What to do before its tools can be read, where that isn't signing in. */
  readonly missing: string;
  readonly edited: EditedUses;
  readonly limits?: ToolRules["limits"];
}

export function McpServerRow(props: McpServerRowProps): ReactNode {
  const { server, note, fix, actions, edited } = props;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li aria-label={server.title} className="flex flex-col">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3 px-5 py-4">
        <McpIcon id={server.id} url={server.url} />
        <div className="flex min-w-0 grow basis-48 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-body font-semibold wrap-anywhere text-foreground">
              {server.title}
            </span>
            <McpStatusChip server={server} />
          </div>
          <p title={server.url} className="text-caption wrap-anywhere text-fg-2">
            {URL.parse(server.url)?.host ?? server.url}
          </p>
          <p className="text-caption text-fg-3">{note}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:gap-1 max-sm:pl-8">
          {fix}
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={`Tools of ${server.title}`}
            onClick={() => {
              setOpen(!open);
            }}
          >
            <Chevron open={open} />
            Tools
          </Button>
          {actions}
        </div>
      </div>
      {open ? (
        <div
          id={id}
          className="flex flex-col gap-2 border-t border-line-faint px-5 pt-4 md:pl-[60px]"
        >
          <Problem text={edited.problem} />
          <ServerTools {...props} />
        </div>
      ) : null}
    </li>
  );
}

function ServerTools(props: McpServerRowProps): ReactNode {
  const { server, page, api, missing, edited, limits } = props;
  const rules = { ...edited, limits };
  if (server.status.state === "ready") {
    // Read again for another address, sign-in, or key, which may have other tools.
    const { url, signIn, status, setup } = server;
    const through = JSON.stringify([
      url,
      signIn,
      status.since,
      setup?.keyHeader,
      setup?.secret?.at,
    ]);
    return <ReadTools key={through} {...props} rules={rules} />;
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-label text-fg-2">
        {server.status.state === "sign_in" ? (
          <>
            <p>Sign in to see this server’s tools. You can still set each group.</p>
            <SignInButton server={server} page={page} api={api} />
          </>
        ) : (
          <p>{missing} You can still set each group.</p>
        )}
      </div>
      <ToolSettings server={server.title} tools={undefined} rules={rules} />
    </>
  );
}

function ReadTools({
  server,
  page,
  api,
  rules,
}: McpServerRowProps & { readonly rules: ToolRules }): ReactNode {
  const load = useLoad(
    useCallback(async () => api.listMcpTools(server.id), [api, server.id]),
    // The answer comes from the outside server, which a change in the chat doesn't alter.
    { followWrites: false },
  );
  return (
    <>
      {load.state === "loading" ? (
        <p role="status" className="text-label text-fg-3">
          Reading {server.title}’s tools…
        </p>
      ) : null}
      {load.state === "failed" ? (
        <div className="flex flex-wrap items-center gap-3">
          <Problem text={load.message} />
          <Button size="sm" variant="outline" onClick={load.retry}>
            Try again
          </Button>
          {server.signIn === "person" && load.code === "forbidden" ? (
            <SignInButton server={server} page={page} api={api} />
          ) : null}
        </div>
      ) : null}
      <ToolSettings
        server={server.title}
        tools={load.state === "loaded" ? load.value.tools : undefined}
        rules={rules}
      />
    </>
  );
}
