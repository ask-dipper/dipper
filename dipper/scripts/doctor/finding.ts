/** One line of what `dipper host doctor` found. */
export interface Finding {
  /** `unsure` is a check that couldn't finish, and doesn't fail the command. */
  readonly level: "ok" | "problem" | "unsure";
  readonly text: string;
}

export const ok = (text: string): Finding => ({ level: "ok", text });
export const problem = (text: string): Finding => ({ level: "problem", text });
export const unsure = (text: string): Finding => ({ level: "unsure", text });
