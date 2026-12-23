// The dialogs that add an MCP server or change one (concept/mcp-servers.md#adding-a-server). A
// server Dipper knows needs at most a client ID. Any other is described by hand.
import type { KnownMcpServer, McpServerList, McpServerView, McpSignIn } from "@dipper/core/browser";
import { useId, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { copy } from "../../components/copy.ts";
import { SourceIcon } from "../../components/source-icon.tsx";
import type { McpServerFields } from "../../stack-api.ts";
import type { McpApi } from "./mcp-changes.ts";
import { McpIcon } from "./mcp-icon.tsx";

interface DialogProps {
  readonly api: McpApi;
  readonly list: McpServerList;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}

/** The fields as typed. */
interface Typed {
  readonly title: string;
  readonly url: string;
  readonly signIn: McpSignIn;
  readonly clientId: string;
  readonly scopes: string;
  readonly keyHeader: string;
}

const EMPTY: Typed = {
  title: "",
  url: "",
  signIn: "person",
  clientId: "",
  scopes: "",
  keyHeader: "",
};

const SIGN_INS: readonly { readonly value: McpSignIn; readonly label: string; about: string }[] = [
  { value: "person", label: "Each person as themselves", about: "The server shows its own page" },
  { value: "key", label: "One shared key", about: "You save it, and everyone uses it" },
  { value: "none", label: "No sign-in", about: "The server is open to anyone" },
];

const ANOTHER = "another";
type Tile = Pick<KnownMcpServer, "id" | "title" | "needsClient" | "clientId" | "note"> & {
  readonly url?: string;
};
const OTHER: Tile = {
  id: ANOTHER,
  title: "Another server",
};

/** What it takes before people can use it. A note without a client to register is about approval. */
function wayIn({ url, needsClient, clientId, note }: Tile): string {
  if (url === undefined) {
    return "Any https address";
  }
  if (clientId !== undefined) {
    return "Uses the client you have";
  }
  if (needsClient === true) {
    return "One-time setup, then sign in";
  }
  return note === undefined ? "Just sign in" : "Sign in once it’s approved";
}
const LABEL = "flex flex-col gap-1.5 text-[13px] font-medium";
const HINT = "text-[12px] font-normal text-fg-3";

const scopesIn = (text: string): string[] => text.split(/[\s,]+/u).filter(Boolean);

/** An ID in the shape mcp.yaml takes, made from the name, that no server has yet. */
export function idFrom(title: string, taken: readonly string[]): string {
  const plain = title
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replace(/^[^a-z]+/u, "")
    .slice(0, 36)
    .replace(/-+$/u, "");
  const id = plain === "" ? "server" : plain;
  let free = id;
  for (let count = 2; taken.includes(free); count += 1) {
    free = `${id}-${String(count)}`;
  }
  return free;
}

/** What a server typed by hand is added with, leaving out what its way of signing in doesn't use. */
function fieldsOf(typed: Typed): McpServerFields {
  const { signIn } = typed;
  const [clientId, keyHeader] = [typed.clientId.trim(), typed.keyHeader.trim()];
  const scopes = scopesIn(typed.scopes);
  return {
    title: typed.title.trim(),
    url: typed.url.trim(),
    signIn,
    ...(signIn === "person" && clientId !== "" ? { clientId } : {}),
    ...(signIn === "person" && scopes.length > 0 ? { scopes } : {}),
    ...(signIn === "key" && keyHeader !== "" ? { keyHeader } : {}),
  };
}

const isHttps = (url: string): boolean => URL.parse(url.trim())?.protocol === "https:";
const isComplete = ({ title, url }: Typed): boolean => title.trim() !== "" && isHttps(url);

/** A server Dipper knows takes only the client ID, where it needs one. */
const knownFields = ({ needsClient }: KnownMcpServer, { clientId }: Typed): McpServerFields =>
  needsClient === true ? { clientId: clientId.trim() } : {};

/** Whether the client's secret is saved, for a server that shares it. */
const hasSecret = ({ servers }: McpServerList, clientId: string | null | undefined): boolean =>
  typeof clientId === "string" &&
  servers.some(({ setup }) => setup?.secret !== undefined && setup.clientId === clientId);

/** Adds a server, and says so when it needs a key or a client secret next. */
export function AddServer({
  api,
  list,
  onAdded,
  ...dialog
}: DialogProps & {
  readonly onAdded: (id: string, needsSecret: boolean) => void;
}): ReactNode {
  const [picked, setPicked] = useState<string>();
  const [typed, setTyped] = useState(EMPTY);
  const known = list.known.find(({ id }) => id === picked);
  const taken = list.servers.map((server) => server.id);
  const id = known?.id ?? idFrom(typed.title, taken);
  const ready =
    known === undefined
      ? picked === ANOTHER && isComplete(typed)
      : known.needsClient !== true || typed.clientId.trim() !== "";
  const add = async (): Promise<void> => {
    const fields = known === undefined ? fieldsOf(typed) : knownFields(known, typed);
    await api.addMcpServer(id, fields);
    const saved = fields.clientId === known?.clientId && hasSecret(list, fields.clientId);
    onAdded(id, !saved && (fields.clientId !== undefined || (known ?? fields).signIn === "key"));
  };
  return (
    <ActionDialog
      title="Add an MCP server"
      description="Everyone here can then use its tools in chat. Tools that only read run without asking, and all others ask first. You can change that after."
      submit={{ label: known === undefined ? "Add server" : `Add ${known.title}`, busy: "Adding…" }}
      disabled={!ready}
      onSubmit={add}
      {...dialog}
    >
      <PickServer
        known={list.known}
        picked={picked}
        onPick={(next) => {
          setPicked(next);
          const shared = list.known.find((each) => each.id === next)?.clientId;
          setTyped({ ...EMPTY, clientId: shared ?? "" });
        }}
      />
      {known === undefined ? null : (
        <KnownFields
          known={known}
          redirectUrl={list.redirectUrl}
          clientId={typed.clientId}
          onClientId={(clientId) => {
            setTyped({ ...typed, clientId });
          }}
        />
      )}
      {picked === ANOTHER ? (
        <ServerFields typed={typed} onTyped={setTyped} redirectUrl={list.redirectUrl} id={id} />
      ) : null}
    </ActionDialog>
  );
}

const TILE =
  "flex cursor-pointer items-center gap-2.5 rounded-control border px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-hover has-checked:border-ring has-checked:bg-selected has-focus-visible:ring-[3px] has-focus-visible:ring-ring";

function PickServer({
  known,
  picked,
  onPick,
}: {
  readonly known: readonly KnownMcpServer[];
  readonly picked: string | undefined;
  readonly onPick: (id: string) => void;
}): ReactNode {
  const name = useId();
  return (
    <fieldset className="grid grid-cols-1 gap-2 min-[440px]:grid-cols-2">
      <legend className="sr-only">Server</legend>
      {[...known, OTHER].map(({ id, title, url, ...rest }) => (
        <label key={id} className={TILE}>
          <input
            type="radio"
            name={name}
            className="sr-only"
            aria-label={title}
            aria-describedby={`${name}-${id}`}
            checked={picked === id}
            onChange={() => {
              onPick(id);
            }}
          />
          {url === undefined ? (
            <SourceIcon kind="library" name={id} />
          ) : (
            <McpIcon id={id} url={url} />
          )}
          <span className="flex min-w-0 flex-col">
            {title}
            <span id={`${name}-${id}`} className={HINT}>
              {wayIn({ id, title, ...(url === undefined ? {} : { url }), ...rest })}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function KnownFields({
  known,
  redirectUrl,
  clientId,
  onClientId,
}: {
  readonly known: KnownMcpServer;
  readonly redirectUrl: string | undefined;
  readonly clientId: string;
  readonly onClientId: (clientId: string) => void;
}): ReactNode {
  // Another client than the one the provider's other servers use has to be registered first.
  const shares = known.clientId !== undefined && clientId.trim() === known.clientId;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 text-[13px] text-fg-2">
        <p className="wrap-anywhere">{known.url}</p>
        {known.note === undefined ? null : <p>{known.note}</p>}
        {shares ? (
          <p>
            It uses the Google client you already set up. In that client’s Google Cloud project,
            turn on the API and the MCP API of {known.title}.
          </p>
        ) : null}
        {shares || known.clientNote === undefined ? null : <p>{known.clientNote}</p>}
      </div>
      {known.needsClient === true ? (
        <>
          <Permissions scopes={known.scopes} />
          {shares ? null : <RedirectAddress url={redirectUrl} title={known.title} />}
          <ClientId value={clientId} onValue={onClientId} required shares={shares} />
        </>
      ) : null}
    </div>
  );
}

/** What to add to the provider's consent screen, for a server whose scopes Dipper names. */
function Permissions({
  scopes = [],
}: {
  readonly scopes?: readonly string[] | undefined;
}): ReactNode {
  return scopes.length === 0 ? null : (
    <div className={LABEL}>
      <span>Permissions to add to the consent screen</span>
      <ul className="flex flex-col gap-1 rounded-control bg-sunken px-3 py-2 font-mono text-[12px] font-normal break-all">
        {scopes.map((scope) => (
          <li key={scope}>{scope}</li>
        ))}
      </ul>
    </div>
  );
}

function ClientId({
  value,
  onValue,
  required = false,
  shares = false,
}: {
  readonly value: string;
  readonly onValue: (value: string) => void;
  readonly required?: boolean;
  /** It is the client other servers use, whose secret they share. */
  readonly shares?: boolean;
}): ReactNode {
  const asked = shares
    ? "Your other Google servers use this client, and share its secret."
    : "The provider gives you this, with a client secret you save next.";
  return (
    <TextField
      label={required ? "Client ID" : "Client ID (optional)"}
      value={value}
      onValue={onValue}
      hint={required ? asked : "Only for a provider that has you register Dipper yourself."}
    />
  );
}

function TextField({
  label,
  hint,
  value,
  onValue,
  problem,
  ...input
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly value: string;
  readonly onValue: (value: string) => void;
  /** Why what is typed can't be used, in place of the hint. */
  readonly problem?: string | undefined;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly inputMode?: "url";
}): ReactNode {
  const id = useId();
  const said = problem ?? hint;
  return (
    <div className={LABEL}>
      <label htmlFor={id}>{label}</label>
      <Input
        {...input}
        id={id}
        className="h-9"
        autoComplete="off"
        spellCheck={false}
        value={value}
        aria-invalid={problem !== undefined}
        aria-describedby={said === undefined ? undefined : `${id}-hint`}
        onChange={(event) => {
          onValue(event.target.value);
        }}
      />
      {said === undefined ? null : (
        <span
          id={`${id}-hint`}
          aria-live="polite"
          className={problem === undefined ? HINT : "text-[12px] font-normal text-destructive"}
        >
          {said}
        </span>
      )}
    </div>
  );
}

/** The address a provider asks for before it lets people come back to Dipper. */
function RedirectAddress({
  url,
  title,
}: {
  readonly url: string | undefined;
  readonly title: string;
}): ReactNode {
  const [said, setSaid] = useState("");
  if (url === undefined) {
    return (
      <p className="text-[13px] text-warning">
        This Dipper has no web address for people to come back to, so nobody can sign in yet.
      </p>
    );
  }
  return (
    <div className={LABEL}>
      <span>Redirect address to register with {title}</span>
      <div className="flex items-start gap-2">
        <code className="min-w-0 grow rounded-control bg-sunken px-3 py-2 font-mono text-[12px] font-normal break-all">
          {url}
        </code>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label="Copy the redirect address"
          onClick={() => {
            void copy(url).then(
              () => {
                setSaid("Copied.");
              },
              () => {
                setSaid("Couldn’t copy. Select the address and copy it.");
              },
            );
          }}
        >
          Copy
        </Button>
      </div>
      <span role="status" className={HINT}>
        {said}
      </span>
    </div>
  );
}

function ServerFields({
  typed,
  onTyped,
  redirectUrl,
  id,
}: {
  readonly typed: Typed;
  readonly onTyped: (typed: Typed) => void;
  readonly redirectUrl: string | undefined;
  readonly id: string;
}): ReactNode {
  const set = (change: Partial<Typed>): void => {
    onTyped({ ...typed, ...change });
  };
  const badUrl = typed.url.trim() !== "" && !isHttps(typed.url);
  return (
    <div className="flex flex-col gap-4">
      <TextField
        label="Name"
        value={typed.title}
        maxLength={60}
        hint={typed.title.trim() === "" ? "What people see, such as Helpdesk." : `Its ID is ${id}.`}
        onValue={(title) => {
          set({ title });
        }}
      />
      <TextField
        label="Address"
        value={typed.url}
        inputMode="url"
        placeholder="https://"
        hint="The server’s own https address, from its documentation."
        problem={badUrl ? "Use a full address that starts with https://." : undefined}
        onValue={(url) => {
          set({ url });
        }}
      />
      <SignInWay
        value={typed.signIn}
        onValue={(signIn) => {
          set({ signIn });
        }}
      />
      {typed.signIn === "person" ? (
        <PersonFields typed={typed} set={set} redirectUrl={redirectUrl} />
      ) : null}
      {typed.signIn === "key" ? (
        <TextField
          label="Header for the key (optional)"
          value={typed.keyHeader}
          placeholder="Authorization"
          hint="Leave it empty to send the key as a bearer token, which most servers want."
          onValue={(keyHeader) => {
            set({ keyHeader });
          }}
        />
      ) : null}
    </div>
  );
}

function PersonFields({
  typed,
  set,
  redirectUrl,
}: {
  readonly typed: Typed;
  readonly set: (change: Partial<Typed>) => void;
  readonly redirectUrl: string | undefined;
}): ReactNode {
  return (
    <>
      <ClientId
        value={typed.clientId}
        onValue={(clientId) => {
          set({ clientId });
        }}
      />
      {typed.clientId.trim() === "" ? null : (
        <RedirectAddress url={redirectUrl} title="the provider" />
      )}
      <TextField
        label="Scopes (optional)"
        value={typed.scopes}
        hint="Separate them with spaces. Leave it empty to ask for what the server suggests."
        onValue={(scopes) => {
          set({ scopes });
        }}
      />
    </>
  );
}

function SignInWay({
  value,
  onValue,
}: {
  readonly value: McpSignIn;
  readonly onValue: (value: McpSignIn) => void;
}): ReactNode {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[13px] font-medium">How people sign in</legend>
      {SIGN_INS.map((way) => (
        <label key={way.value} className="flex cursor-pointer items-start gap-2.5 text-[13px]">
          <input
            type="radio"
            name={name}
            className="mt-0.5 size-4 shrink-0 accent-foreground"
            checked={value === way.value}
            onChange={() => {
              onValue(way.value);
            }}
          />
          <span className="flex flex-col">
            {way.label}
            <span className={HINT}>{way.about}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const typedFrom = ({ title, url, signIn, setup }: McpServerView): Typed => ({
  title,
  url,
  signIn,
  clientId: setup?.clientId ?? "",
  scopes: setup?.scopes.join(" ") ?? "",
  keyHeader: setup?.keyHeader ?? "",
});

/** Only what differs, with null for a setting that was cleared. */
function changesTo(server: McpServerView, typed: Typed): McpServerFields {
  const [before, after] = [fieldsOf(typedFrom(server)), fieldsOf(typed)];
  const keys = ["title", "url", "signIn", "clientId", "scopes", "keyHeader"] as const;
  const changed = keys.filter((key) => String(before[key] ?? "") !== String(after[key] ?? ""));
  return Object.fromEntries(changed.map((key) => [key, after[key] ?? null]));
}

/** A client secret is no use with another client, so a new client ID needs its own. */
const secretNote = ({ setup }: McpServerView, { clientId }: { clientId?: unknown }): string =>
  clientId !== undefined && setup?.clientId !== undefined && setup.secret !== undefined
    ? " The client secret saved now is only for the old client ID."
    : "";

export function EditServer({
  api,
  list,
  server,
  onChanged,
  ...dialog
}: DialogProps & {
  readonly server: McpServerView;
  readonly onChanged: () => void;
}): ReactNode {
  // As it was when the dialog opened, so what someone else changes meanwhile isn't put back.
  const [first] = useState(server);
  const [typed, setTyped] = useState(() => typedFrom(first));
  const changes = changesTo(first, typed);
  return (
    <ActionDialog
      title={`Edit ${server.title}`}
      description={`If you change the address, saved keys and sign-ins stop working, so people sign in again.${secretNote(first, changes)}`}
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={!isComplete(typed) || Object.keys(changes).length === 0}
      onSubmit={async () => {
        await api.editMcpServer(server.id, changes);
        onChanged();
      }}
      {...dialog}
    >
      <ServerFields
        typed={typed}
        onTyped={setTyped}
        redirectUrl={list.redirectUrl}
        id={server.id}
      />
    </ActionDialog>
  );
}
