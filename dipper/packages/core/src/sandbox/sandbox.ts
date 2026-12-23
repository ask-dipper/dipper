// What runs a code run's container. Whoever starts the chat hands one to commands, as with the web
// reader; the Docker one is in docker.ts, and tests pass a stand-in.
import type { Readable, Writable } from "node:stream";

/** One run's process: the pipe to it, and how to stop it. */
export interface SandboxProcess {
  /** Where Dipper writes the script and its replies. */
  readonly stdin: Writable;
  /** Where the run writes its calls and its last line. */
  readonly stdout: Readable;
  /** What the container itself says, such as why it couldn't start. */
  readonly stderr: Readable;
  /** Stops the run at once. Safe to call more than once. */
  readonly stop: () => void;
}

/** Starts code runs, each in a fresh container. */
export interface Sandbox {
  readonly start: () => SandboxProcess;
}
