// The AI providers a workspace has: the ones Dipper comes with, each at its own address unless an
// admin gave it another, then the ones admins added.
import { AI_PRESETS, aiPreset, modelsListOf, type AiPreset } from "./presets.ts";
import type { AiApi } from "./schemas.ts";
import type { AiProviderSettings, AiProvidersSettings } from "./settings-file.ts";

export interface ResolvedProvider {
  readonly id: string;
  readonly name: string;
  /** Added by an admin, not one Dipper comes with. */
  readonly custom: boolean;
  readonly api: AiApi;
  /** Where its requests go. */
  readonly baseUrl: string;
  /** For one Dipper comes with, its own address. */
  readonly defaultBaseUrl?: string;
  /** Not on an address Dipper comes with, so every request goes through guardedFetch. */
  readonly guarded: boolean;
  readonly keyless: boolean;
  readonly keysUrl?: string;
  /** Where its list of models is, under the base URL, and in whose shape. */
  readonly list: AiPreset["list"];
}

function presetProvider(
  { id, name, api, baseUrl, keysUrl, list }: AiPreset,
  settings: AiProviderSettings | undefined,
): ResolvedProvider {
  const address = settings?.baseUrl ?? baseUrl;
  return {
    id,
    name,
    custom: false,
    api,
    baseUrl: address,
    defaultBaseUrl: baseUrl,
    guarded: address !== baseUrl,
    keyless: false,
    keysUrl,
    list,
  };
}

function customProvider(
  id: string,
  { name = id, api, baseUrl, keyless }: AiProviderSettings,
): ResolvedProvider[] {
  // The config's reader has already refused a custom provider without both.
  return api === undefined || baseUrl === undefined
    ? []
    : [
        {
          id,
          name,
          custom: true,
          api,
          baseUrl,
          guarded: true,
          keyless: keyless === true,
          list: modelsListOf(api),
        },
      ];
}

/** Every provider, the built-in ones first, then the admins' own as the config lists them. */
export function resolveProviders(settings: AiProvidersSettings): ResolvedProvider[] {
  return [
    ...AI_PRESETS.map((preset) => presetProvider(preset, settings[preset.id])),
    ...Object.entries(settings).flatMap(([id, provider]) =>
      aiPreset(id) === undefined ? customProvider(id, provider) : [],
    ),
  ];
}

export function resolveProvider(
  settings: AiProvidersSettings,
  id: string,
): ResolvedProvider | undefined {
  return resolveProviders(settings).find((provider) => provider.id === id);
}
