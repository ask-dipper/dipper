// What every part of the page is given: the settings, how to change them, and what is open.
import type { AiSettings } from "@dipper/core/browser";
import type { Api } from "../../../api.ts";
import { forgetStatus } from "../../../chat/chat-api.ts";
import type { ShowToast } from "../../../components/toast.tsx";
import { reportWrote } from "../../../data/change-signal.ts";
import type { Reader, Role } from "./names.ts";
import type { Opened } from "./opened.ts";

/** What the keys to other tools need. A developer runs all of it, and none of it is an admin's. */
export type ToolKeysApi = Pick<
  Api,
  | "calendar"
  | "getRun"
  | "getSourceKeyForm"
  | "getWorkspaceInstructions"
  | "listConnections"
  | "listSourceKeys"
  | "listSources"
  | "loadHistory"
  | "loadSource"
  | "loadSourceDays"
  | "nameSourceConnection"
  | "removeConnection"
  | "removeSourceKey"
  | "saveConnection"
  | "setSourceKey"
  | "setWorkspaceInstructions"
  | "switchSchedule"
  | "turnOnSource"
>;

export type ApiSettingsApi = ToolKeysApi &
  Pick<
    Api,
    | "getAiSettings"
    | "getChatSharing"
    | "listAiModels"
    | "removeAiKey"
    | "removeAiProvider"
    | "saveAiProvider"
    | "setAiKey"
    | "setAiModels"
    | "setChatSharing"
    | "setUsageLimits"
    | "testAiModel"
    | "usageStatus"
  >;

/** What one part of the page needs whatever it shows. */
export interface PartProps {
  readonly api: ToolKeysApi;
  readonly opened: Opened;
  readonly reader: Reader;
  readonly toast: ShowToast;
}

/** What the parts about AI models and providers need. */
export interface AiProps extends PartProps {
  readonly api: ApiSettingsApi;
  readonly settings: AiSettings;
  /** Shows the settings a command answered with. */
  readonly keep: (settings: AiSettings) => void;
  /** Reads the settings again, after a command that answers with something else. */
  readonly refresh: () => Promise<AiSettings | undefined>;
}

/**
 * The same calls, where each change that can turn chat on or off, or change its models, has the
 * open chat ask the server again, so Ask appears without a reload. A saved limit has the page read
 * again too, so a read that began before the save can't put the old one back.
 */
export function followedByChat(api: ApiSettingsApi): ApiSettingsApi {
  const then = async <T>(change: Promise<T>): Promise<T> => {
    const answer = await change;
    forgetStatus();
    reportWrote();
    return answer;
  };
  return {
    ...api,
    setAiModels: async (change) => then(api.setAiModels(change)),
    setChatSharing: async (on) => then(api.setChatSharing(on)),
    setAiKey: async (input) => then(api.setAiKey(input)),
    removeAiKey: async (provider) => then(api.removeAiKey(provider)),
    saveAiProvider: async (input) => then(api.saveAiProvider(input)),
    removeAiProvider: async (id) => then(api.removeAiProvider(id)),
    setUsageLimits: async (change) => {
      const answer = await api.setUsageLimits(change);
      reportWrote();
      return answer;
    },
  };
}

/** The top line's button: the key to add, then the same button turns chat on. */
export const NEXT_STEP_ID = "next-step";
export const modelButtonId = (role: Role): string => `${role}-model`;
/** The field for the workspace's limit (limits.tsx). */
const WORKSPACE_LIMIT_ID = "workspace-limit";

function focusOn(id: string): void {
  document.getElementById(id)?.focus();
}

/** Moves the focus to Turn on chat, once a saved key makes that the next thing to do. */
export const focusTurnOnChat = (): void => {
  focusOn(NEXT_STEP_ID);
};

/** Moves the focus to a role's model, when the button that was pressed goes away. */
export const focusModel = (role: Role): void => {
  focusOn(modelButtonId(role));
};

/** Moves the focus to the workspace's limit, which scrolls to it. */
export const focusWorkspaceLimit = (): void => {
  focusOn(WORKSPACE_LIMIT_ID);
};
