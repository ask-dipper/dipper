/** The page that leads to a tool's key step by step, for a source whose key form has the steps. */
export const connectPath = (source: string): string =>
  `/settings/api/connect/${encodeURIComponent(source)}`;
