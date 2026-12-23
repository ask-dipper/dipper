// What web.read reads pages with. Whoever starts a surface hands one to commands, as with tokens.

/** A web page as text. */
export interface WebPage {
  readonly url: string;
  readonly text: string;
}

/** Reads web pages for web.read. */
export interface WebReader {
  readonly read: (url: string, signal?: AbortSignal) => Promise<WebPage>;
}
