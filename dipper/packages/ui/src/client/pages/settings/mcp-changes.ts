// What the MCP servers page and the MCP sign-ins page share: the list of servers, changes to what
// tools may do, and starting a sign-in (concept/mcp-servers.md).
import {
  changedUses,
  type McpPage,
  type McpServerList,
  type McpServerView,
  type McpUses,
  type McpChoiceChange,
} from "@dipper/core/browser";
import { useCallback, useState } from "react";
import { ApiError, type Api } from "../../api.ts";
import { useSaves, type Patch } from "../../data/ahead.ts";
import { errorMessage, useLoad, type Load } from "../../data/load.ts";
import type { McpCommands } from "../../stack-api.ts";

export type McpApi = McpCommands & Pick<Api, "calendar">;

export interface McpServers {
  readonly load: Load<McpServerList>;
  /** Reads the list again, quietly, after a change. */
  readonly reload: () => void;
  /** Changes one server on screen to what was just saved, before the list is read again. */
  readonly patch: PatchServer;
}

export type PatchServer = (id: string, edit: (server: McpServerView) => McpServerView) => void;

export function useMcpServers(api: McpApi): McpServers {
  const [changes, setChanges] = useState(0);
  const load = useLoad(
    useCallback(async () => api.listMcpServers(), [api]),
    { again: changes },
  );
  const { change } = load;
  const reload = useCallback(() => {
    setChanges((count) => count + 1);
  }, []);
  const patch = useCallback<PatchServer>(
    (id, edit) => {
      change((list) => ({
        ...list,
        servers: list.servers.map((server) => (server.id === id ? edit(server) : server)),
      }));
    },
    [change],
  );
  return { load, reload, patch };
}

export interface EditedUses {
  /** What the server last said, with the changes made here on top (data/ahead.ts). */
  readonly uses: McpUses;
  /** Why the last change failed. */
  readonly problem: string | undefined;
  readonly change: (change: McpChoiceChange) => void;
}

interface Saving {
  readonly save: (change: McpChoiceChange) => Promise<void>;
  /** Puts a saved change into the list on screen. */
  readonly keep: (patch: Patch<McpUses>) => void;
  /** Reads the list again, whether or not the change was saved. */
  readonly onSettled: () => void;
}

/** Settings that change on screen at once and are saved behind it, since each save writes them all. */
export function useEditedUses(from: McpUses, { save, keep, onSettled }: Saving): EditedUses {
  const { shown, send } = useSaves(from, keep);
  const [problem, setProblem] = useState<string>();
  const change = async (edit: McpChoiceChange): Promise<void> => {
    setProblem(undefined);
    try {
      await send(
        (uses) => changedUses(uses, edit),
        async () => save(edit),
      );
    } catch (error) {
      setProblem(errorMessage(error));
    }
    // After a failure too: a limit may have changed elsewhere, or the save may have worked.
    onSettled();
  };
  return { uses: shown, problem, change: (edit) => void change(edit) };
}

/** Opens the provider's page. Only ever an https one, whatever address the server gave. */
export async function goToSignIn(api: McpApi, server: string, page: McpPage): Promise<void> {
  const url = await api.startMcpSignIn(server, page);
  if (URL.parse(url)?.protocol !== "https:") {
    throw new ApiError(
      "This server’s sign-in page isn’t at an https address, so it wasn’t opened.",
    );
  }
  window.location.assign(url);
}
