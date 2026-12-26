/** One line of what `dipper host doctor` found. */
export interface Finding {
  /**
   * `missing` is a part of setting the client up that is still to do, and `unsure` a check that
   * couldn't finish. Only a `problem` fails the command.
   */
  readonly level: "ok" | "problem" | "missing" | "unsure";
  readonly text: string;
}

export const ok = (text: string): Finding => ({ level: "ok", text });
export const problem = (text: string): Finding => ({ level: "problem", text });
export const missing = (text: string): Finding => ({ level: "missing", text });
export const unsure = (text: string): Finding => ({ level: "unsure", text });
