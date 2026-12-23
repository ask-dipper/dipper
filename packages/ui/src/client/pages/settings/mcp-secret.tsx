// The dialog that saves an MCP server's shared key, or the secret of the OAuth client an admin
// registered (concept/mcp-servers.md#sign-ins-and-keys). The secret goes from the field to the
// command. It is never kept in the page's state, and nobody can read it again.
import { listed, type McpServerView } from "@dipper/core/browser";
import { useCallback, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { Problem } from "../../states/problem.tsx";
import type { McpApi } from "./mcp-changes.ts";

/** What the server's secret is called, or undefined for a server that takes none. */
export function secretName({ signIn, setup }: McpServerView): string | undefined {
  if (signIn === "key") {
    return "key";
  }
  return signIn === "person" && setup?.clientId !== undefined ? "client secret" : undefined;
}

/** Whose secret it also is. */
const sharedText = ({ setup }: McpServerView): string =>
  setup?.sharedWith === undefined ? "" : `, and ${listed(setup.sharedWith)} will use it too`;

/** Where the secret goes: a key to the server, and a client secret only to its provider. */
interface Goes {
  readonly host: string;
  readonly provider?: string;
}

function useGoes(api: McpApi, server: McpServerView): Load<Goes> {
  const { id, url, signIn } = server;
  return useLoad(
    useCallback(async () => {
      if (signIn === "key") {
        return { host: new URL(url).host };
      }
      const host = await api.findMcpProvider(id);
      return { host, provider: host };
    }, [api, id, url, signIn]),
    { followWrites: false },
  );
}

function goesText(goes: Load<Goes>): string {
  if (goes.state === "loaded") {
    return `Dipper will send it only to ${goes.value.host}`;
  }
  return goes.state === "loading" ? "Finding where it goes…" : "It can’t be saved yet.";
}

export function SaveSecret({
  api,
  server: current,
  name: currentName,
  onChanged,
  ...dialog
}: {
  readonly api: McpApi;
  readonly server: McpServerView;
  readonly name: string;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
  readonly onChanged: () => void;
  readonly onClose: () => void;
}): ReactNode {
  // As it was when the dialog opened. If it changes meanwhile, saving is refused.
  const [{ server, name }] = useState({ server: current, name: currentName });
  const input = useRef<HTMLInputElement>(null);
  const goes = useGoes(api, server);
  const send = async (): Promise<void> => {
    const field = input.current;
    if (field === null || goes.state !== "loaded") {
      return;
    }
    const { provider } = goes.value;
    const clientId = server.setup?.clientId;
    await api.saveMcpSecret(server.id, {
      secret: field.value.trim(),
      url: server.url,
      signIn: server.signIn,
      ...(clientId === undefined ? {} : { clientId }),
      ...(provider === undefined ? {} : { provider }),
    });
    field.value = "";
    onChanged();
  };
  const replaces = server.setup?.secret !== undefined;
  return (
    <ActionDialog
      title={`${replaces ? "Replace" : "Save"} the ${name} for ${server.title}`}
      description={
        name === "key"
          ? "Everyone here uses this one key. Dipper keeps it encrypted, and nobody can read it again."
          : `It goes with the client ID you registered${sharedText(server)}. Dipper keeps it encrypted, and nobody can read it again.`
      }
      submit={{ label: `Save ${name}`, busy: "Saving…" }}
      disabled={goes.state !== "loaded"}
      onSubmit={send}
      {...dialog}
    >
      <SecretField input={input} label={name === "key" ? "Key" : "Client secret"} goes={goes} />
    </ActionDialog>
  );
}

function SecretField({
  input,
  label,
  goes,
}: {
  readonly input: RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly goes: Load<Goes>;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5 text-[13px] font-medium">
      <label htmlFor={id}>{label}</label>
      {/* Uncontrolled and unnamed, so neither the page's state nor its HTML ever holds it. */}
      <Input
        ref={input}
        id={id}
        type="password"
        required
        autoComplete="off"
        spellCheck={false}
        className="h-9"
        aria-describedby={`${id}-goes`}
      />
      <span id={`${id}-goes`} className="text-[12px] font-normal wrap-anywhere text-fg-3">
        {goesText(goes)}
      </span>
      <Problem
        text={goes.state === "failed" ? goes.message : undefined}
        className="text-[12.5px] font-normal text-destructive"
      />
    </div>
  );
}
