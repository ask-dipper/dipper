// Work that only the main thread may do. The web server answers most reads on worker threads
// (packages/server/src/read-worker.ts), and hands a read that needs any of this back to its main
// thread. Outside such a thread nothing here refuses anything.

let isReadWorker = false;

/** Marks this thread as one that only answers reads, once, as it starts. */
export function markReadWorker(): void {
  isReadWorker = true;
}

/**
 * A read worker can't do this. The main thread runs the whole command again, so nothing may catch
 * this and carry on: the answer would be wrong, or the work done twice.
 */
export class NeedsMain extends Error {
  constructor(what: string) {
    super(`Only the main thread can use ${what}.`);
  }
}

/** Refuses to go on in a read worker, before any work the main thread would repeat. */
export function needsMainThread(what: string): void {
  if (isReadWorker) {
    throw new NeedsMain(what);
  }
}
