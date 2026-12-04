// The themes Storybook's toolbar offers: every palette core knows, so a new one shows up here by
// itself. Each becomes what theme.get would return for a client that picked it.
import { chartVariables, PALETTES, type ThemeResult } from "@dipper/core/browser";

/** The names the toolbar lists. */
export const THEMES: readonly string[] = [...PALETTES.keys()];

/** The theme a story shows until the toolbar picks another. */
export const DEFAULT_THEME = THEMES[0] ?? "";

/**
 * theme.get's result for the theme picked in the toolbar, for a story to pass on as a `theme`
 * prop. An unknown name gets no series colors, so the stylesheet's own show.
 */
export function storyTheme(globals: { readonly theme?: unknown }): ThemeResult {
  const palette = PALETTES.get(typeof globals.theme === "string" ? globals.theme : DEFAULT_THEME);
  const none = { light: {}, dark: {} };
  return { chart: palette === undefined ? none : chartVariables(palette), colors: {} };
}
