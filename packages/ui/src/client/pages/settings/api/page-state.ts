// What every part of the page is given: the settings, how to change them, and what is open.
import type { AiSettings } from "@dipper/core/browser";
import type { Api } from "../../../api.ts";
import type { ShowToast } from "../../../components/toast.tsx";
import type { Reader } from "./names.ts";
import type { Opened } from "./opened.ts";

export type ApiSettingsApi = Pick<
  Api,
  | "calendar"
  | "getAiSettings"
  | "getSourceKeyForm"
  | "listAiModels"
  | "listSourceKeys"
  | "removeAiKey"
  | "removeAiProvider"
  | "removeSourceKey"
  | "saveAiProvider"
  | "setAiKey"
  | "setAiModels"
  | "setSourceKey"
  | "setUsageLimits"
  | "testAiModel"
  | "usageStatus"
>;

/** What one part of the page needs whatever it shows. */
export interface PartProps {
  readonly api: ApiSettingsApi;
  readonly opened: Opened;
  readonly reader: Reader;
  readonly toast: ShowToast;
}

/** What the parts about AI models and providers need. */
export interface AiProps extends PartProps {
  readonly settings: AiSettings;
  /** Shows the settings a command answered with. */
  readonly keep: (settings: AiSettings) => void;
  /** Reads the settings again, after a command that answers with something else. */
  readonly refresh: () => Promise<AiSettings | undefined>;
}
