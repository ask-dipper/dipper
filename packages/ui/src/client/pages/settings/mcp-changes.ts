// What the MCP servers page and the MCP sign-ins page share: the list of servers, changes to what
// tools may do, and starting a sign-in (concept/mcp-servers.md).
import {
  changedUses,
  type McpPage,
  type McpServerList,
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
}

export function useMcpServers(api: McpApi): McpServers {
  const [changes, setChanges] = useState(0);
  const load = useLoad(
    useCallback(async () => api.listMcpServers(), [api]),
    // Edits made here go once a fresh answer comes, even one equal to the last.
    { again: changes, keepEqual: false },
  );
  const reload = useCallback(() => {
    setChanges((count) => count + 1);
  }, []);
  return { load, reload };
}

interface Edit {
  readonly change: McpChoiceChange;
  readonly saved: boolean;
}

export interface EditedUses {
  /** What the server last said, with the changes made here on top. */
  readonly uses: McpUses;
  /** Why the last change failed. */
  readonly problem: string | undefined;
  readonly change: (change: McpChoiceChange) => void;
}

/**
 * Settings that change on screen at once and are saved behind it, one at a time, since each save
 * writes them all. A change that fails goes back.
 */
export function useEditedUses(
  from: McpUses,
  save: (change: McpChoiceChange) => Promise<void>,
  onSettled: () => void,
): EditedUses {
  const [seen, setSeen] = useState(from);
  const [edits, setEdits] = useState<readonly Edit[]>([]);
  const [problem, setProblem] = useState<string>();
  const last = useRef(Promise.resolve());
  if (seen !== from) {
    // A fresh list already holds what was saved.
    setSeen(from);
    setEdits(edits.filter(({ saved }) => !saved));
  }
  const send = async (edit: Edit): Promise<void> => {
    try {
      await save(edit.change);
      setEdits((now) => now.map((each) => (each === edit ? { ...each, saved: true } : each)));
    } catch (error) {
      setEdits((now) => now.filter((each) => each !== edit));
      setProblem(errorMessage(error));
    }
    // After a failure too: a limit may have changed elsewhere, or the save may have worked.
    onSettled();
  };
  return {
    uses: edits.reduce((uses, { change }) => changedUses(uses, change), from),
    problem,
    change: (change) => {
      const edit: Edit = { change, saved: false };
      setProblem(undefined);
      setEdits((now) => [...now, edit]);
      last.current = last.current.then(async () => send(edit));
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
