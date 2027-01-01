// What people wrote down about how an app must be changed, in Markdown (concept/custom-apps.md and
// concept/apps.md#instructions). An app holds its own, and the workspace's settings hold one set for
// every app. Dipper gives both to its agent before the agent's first change.
import Type from "typebox";

/** The longest either may be. It is checked when they are saved, never later. */
export const MAX_INSTRUCTIONS = 4000;

export const Instructions = Type.String({
  minLength: 1,
  maxLength: MAX_INSTRUCTIONS,
  pattern: "\\S",
  description: `Markdown, up to ${MAX_INSTRUCTIONS.toLocaleString("en-US")} characters, on how this must be changed, such as: Keep this dashboard to six cards. Everyone who can open the app can read them.`,
});
