import { NOTHING } from "../strict.ts";
import { defineCommand } from "../command.ts";
import { readClientConfig } from "../context.ts";
import { loadTheme } from "../theme/load.ts";
import { chartVariables } from "../theme/palette.ts";
import { ThemeResult } from "../theme/result.ts";

export const themeGet = defineCommand({
  name: "theme.get",
  description:
    "Returns the client's chart colors as CSS variables for light and dark mode (--chart-1 to --chart-8, and --chart-other for values past the eighth), and the palette slots colors.yaml maps to dimension values.",
  input: NOTHING,
  output: ThemeResult,
  effects: "read",
  role: "viewer",
  run: async (_input, context) => {
    const { theme } = await readClientConfig(context.repoDir);
    const { palette, slotMap } = await loadTheme(context.repoDir, theme);
    return { result: { chart: chartVariables(palette), colors: slotMap } };
  },
});
