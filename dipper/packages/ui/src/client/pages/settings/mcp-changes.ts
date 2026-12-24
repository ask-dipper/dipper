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
import { useCallback, useRef, useState } from "react";
import { ApiError, type Api } from "../../api.ts";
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
  /** What the server last said, with the changes made here on top. */
  readonly uses: McpUses;
  /** Why the last change failed. */
  readonly problem: string | undefined;
  readonly change: (change: McpChoiceChange) => void;
}

interface Saving {
  readonly save: (change: McpChoiceChange) => Promise<void>;
  /** Puts a saved change into the list on screen. */
  readonly onSaved: (change: McpChoiceChange) => void;
  /** Reads the list again, whether or not the change was saved. */
  readonly onSettled: () => void;
}

/**
 * Settings that change on screen at once and are saved behind it, one at a time, since each save
 * writes them all. A change that fails goes back.
 */
export function useEditedUses(from: McpUses, { save, onSaved, onSettled }: Saving): EditedUses {
  const [edits, setEdits] = useState<readonly McpChoiceChange[]>([]);
  const [problem, setProblem] = useState<string>();
  const last = useRef(Promise.resolve());
  const send = async (edit: McpChoiceChange): Promise<void> => {
    try {
      await save(edit);
      onSaved(edit);
    } catch (error) {
      setProblem(errorMessage(error));
    }
    setEdits((now) => now.filter((each) => each !== edit));
    // After a failure too: a limit may have changed elsewhere, or the save may have worked.
    onSettled();
  };
  return {
    uses: edits.reduce(changedUses, from),
    problem,
    change: (change) => {
      setProblem(undefined);
      setEdits((now) => [...now, change]);
      last.current = last.current.then(async () => send(change));
    },
  };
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
