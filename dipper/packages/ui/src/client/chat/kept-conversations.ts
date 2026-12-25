// The conversations the person had open or points at, so choosing one shows it at once. What is kept
// only fills the time until the server answers: opening one always reads it again. It lives in this
// page's memory alone.
import type { ChatApi } from "./chat-api.ts";
import type { Detail } from "./state.ts";

/** How many conversations are kept. The one kept longest ago goes first. */
const MOST = 20;

/** How long the person points at a conversation before it is read, so passing over one isn't. */
const DWELL_MS = 60;

export class KeptConversations {
  private readonly fetch: ChatApi["get"];
  private readonly details = new Map<string, Detail>();
  private readonly reading = new Map<string, Promise<Detail>>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(fetch: ChatApi["get"]) {
    this.fetch = fetch;
  }

  get(id: string): Detail | undefined {
    return this.details.get(id);
  }

  keep(id: string, detail: Detail): void {
    this.details.delete(id);
    this.details.set(id, detail);
    const [oldest] = this.details.keys();
    if (this.details.size > MOST && oldest !== undefined) {
      this.details.delete(oldest);
    }
  }

  /** Drops the conversation, with any read of it still on its way. */
  forget(id: string): void {
    this.details.delete(id);
    this.reading.delete(id);
  }

  /** Reads the conversation and keeps it, or joins the read already on its way. */
  async read(id: string): Promise<Detail> {
    const going = this.reading.get(id);
    if (going !== undefined) {
      return going;
    }
    const read = this.fetch(id);
    this.reading.set(id, read);
    const isWanted = (): boolean => this.reading.get(id) === read;
    try {
      const detail = await read;
      if (isWanted()) {
        this.keep(id, detail);
      }
      return detail;
    } finally {
      if (isWanted()) {
        this.reading.delete(id);
      }
    }
  }

  /** Reads the conversation shortly, unless it is kept or the person points at another first. */
  readSoon(id: string): void {
    this.stop();
    if (this.details.has(id)) {
      return;
    }
    this.timer = setTimeout(() => {
      // Opening the conversation reads it again, and says what went wrong.
      this.read(id).catch(() => undefined);
    }, DWELL_MS);
  }

  /** Reads nothing more ahead. */
  stop(): void {
    clearTimeout(this.timer);
  }
}
