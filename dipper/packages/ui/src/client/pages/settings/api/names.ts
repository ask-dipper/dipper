// The words the page uses for models, providers, and where a key comes from.
import type { AiKeyStatus, AiProvider, AiRole, AiSettings, KeyStatus } from "@dipper/core/browser";
import type { Clock } from "../../../data/clock.ts";
import { dayOf } from "../../../data/when.ts";

/** The two models an admin chooses. */
export type Role = "regular" | "fast";

export const ROLE_NAMES: Readonly<Record<AiRole, string>> = {
  primary: "Regular model",
  fast: "Fast model",
  fallback: "Backup model",
};

/** Where TypeSafe answers for Jev. */
export const TYPESAFE_URL = "https://api.typesafe.ai";

/** Where people make a TypeSafe key (https://docs.typesafe.ai/introduction/quickstart). */
export const TYPESAFE_KEYS_URL = "https://console.typesafe.ai/keys";

/** The provider half of provider/model. */
export const providerId = (model: string): string => model.slice(0, model.indexOf("/"));

export const providerOf = (
  settings: Pick<AiSettings, "providers">,
  model: string,
): AiProvider | undefined => settings.providers.find(({ id }) => id === providerId(model));

/** The host an address points to, which is where a key goes. */
export function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : url;
}

/** Whether a provider can be asked: it has a key that still opens, or takes none. */
export const isReady = ({ keyless, key }: Pick<AiProvider, "keyless" | "key">): boolean =>
  keyless || key.source === "saved" || key.source === "server";

/**
 * The provider of a model in use that runs on the host's key, which an admin's own key would take
 * over from: the regular model's first.
 */
export function onHostKey({ providers }: Pick<AiSettings, "providers">): AiProvider | undefined {
  const used = providers.filter(({ key, uses }) => key.source === "server" && uses.length > 0);
  return used.find(({ uses }) => uses.includes("primary")) ?? used[0];
}

/** Who is looking and in which time zone, to write "Saved by you on Nov 3". */
export interface Reader extends Clock {
  readonly email: string | null;
}

export function savedText(
  { setBy, setAt }: Pick<KeyStatus, "setBy" | "setAt">,
  reader: Reader,
): string {
  const mine = setBy !== undefined && setBy.toLowerCase() === reader.email?.toLowerCase();
  const by = setBy === undefined ? "" : ` by ${mine ? "you" : setBy}`;
  const on = setAt === undefined ? "" : ` on ${dayOf(setAt, reader.now, reader.timezone)}`;
  return `Saved${by}${on}`;
}

/** Where a provider's key comes from, in a few words. */
export function aiKeyText(key: AiKeyStatus, reader: Reader): string {
  switch (key.source) {
    case "saved":
      return `${savedText(key, reader)}${key.ending === undefined ? "" : `, ends\u00a0in\u00a0${key.ending}`}`;
    case "server":
      return "Your host’s key";
    case "none":
      return "No key";
    case "unreadable":
      return "No longer works. Its address or the server’s secret changed.";
  }
}

/** Where a data connection's key stands, in a few words. */
export function sourceKeyText(key: KeyStatus, form: boolean, reader: Reader): string {
  if (!key.set) {
    return form ? "No key" : "No key. Whoever hosts Dipper writes it on the server.";
  }
  // A file nobody entered in Dipper was written by hand.
  return key.setBy === undefined ? "Set on the server" : savedText(key, reader);
}
