// Changes the chart palette in the workspace's theme file (concept/themes.md), or makes the file and
// points dipper.config.yaml at it, in one commit as the person.
import { normalize } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { changeRepoFile, type Edited } from "../change-repo.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readable } from "../settings/change.ts";
import { CONFIG_FILE } from "../settings/keys.ts";
import { withValues } from "../settings/yaml.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { readClientYaml } from "../loads/current.ts";
import { repoText } from "../repo/files.ts";
import { clientBlocks } from "../sources/client-yaml.ts";
import { resolvePalette } from "./palette-check.ts";
import type { PaletteSetting } from "./palette.ts";

/** The theme file Dipper makes for a workspace that has none. */
const NEW_THEME = "./themes/workspace.yaml";

interface SetPalette {
  /** The theme file, from the client repo's root. */
  readonly file: string;
  readonly changed: boolean;
}

export async function setPalette(context: Context, palette: PaletteSetting): Promise<SetPalette> {
  const checked = resolvePalette(palette);
  if ("problems" in checked) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return changeRepoFile(context, CONFIG_FILE, async (config): Promise<Edited<SetPalette>> => {
    const settings = readable({
      [CONFIG_FILE]: config,
      [CLIENT_YAML]: await readClientYaml(context),
    });
    const theme = settings.theme ?? NEW_THEME;
    const file = normalize(theme);
    const before = await repoText(context.repoDir, file);
    const text = withValues(before ?? "", file, new Map([["palette", palette]]));
    // A file nothing names colors no chart, so its palette is still to be set.
    const same =
      settings.theme !== undefined &&
      isDeepStrictEqual(clientBlocks(before ?? "").value(["palette"]), palette);
    const message = "Change the chart palette";
    return same
      ? { text: config, message, result: { file, changed: false } }
      : {
          text:
            settings.theme === undefined
              ? withValues(config ?? "", CONFIG_FILE, new Map([["theme", theme]]))
              : config,
          message,
          result: { file, changed: true },
          also: [{ file, text }],
        };
  });
}
