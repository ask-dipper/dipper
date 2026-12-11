import Type from "typebox";
import { NOTHING } from "../strict.ts";
import { Member } from "../cube/schema.ts";
import { setSeriesColor } from "../theme/edit-colors.ts";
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

export const themeSeriesSet = defineCommand({
  name: "theme.series.set",
  description:
    "Sets or clears a shared palette slot for an exact dimension value in colors.yaml. Slots are 1 to 8. Use null to clear a mapping. A slot can hold one value per dimension.",
  guidance:
    "Read theme.get to see current mappings and palette colors in both modes. Ask before saving a workspace-wide mapping. Use labels that everyone in the workspace can see.",
  input: Type.Object(
    {
      dimension: Member,
      value: Type.String({ description: "The exact dimension value as it appears in the data." }),
      slot: Type.Union([Type.Integer({ minimum: 1, maximum: 8 }), Type.Null()]),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ changed: Type.Boolean() }),
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: "developer",
  run: async (input, context) => ({
    result: { changed: await setSeriesColor(context, input) },
  }),
});
