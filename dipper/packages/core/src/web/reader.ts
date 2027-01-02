// What web.read reads pages with, and app.slides.images.fetch pictures. Whoever starts a surface hands one to commands, as with tokens.

/** A web page as text. */
export interface WebPage {
  readonly url: string;
  readonly text: string;
}

/** Reads web pages and pictures, each from the address's own host only. */
export interface WebReader {
  readonly read: (url: string, signal?: AbortSignal) => Promise<WebPage>;
  /** The picture's bytes as sent. Whoever asks checks that they are one. Refuses over `maxBytes`. */
  readonly picture: (url: string, maxBytes: number, signal?: AbortSignal) => Promise<Buffer>;
}
