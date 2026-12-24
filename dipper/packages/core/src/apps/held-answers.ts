// Port between answer.export and the web server: a chart that is in no conversation has no page a
// headless browser could open, so the server lends it one for as long as the picture takes.
import type { ShownAnswer } from "../chat/conversation-schema.ts";

/** Where the answer's page finds it, in the place of a conversation and its call. */
interface HeldAnswer {
  readonly conversation: string;
  readonly call: string;
  readonly release: () => void;
}

export interface HeldAnswers {
  /** Holds the answer for this person alone until `release`. */
  readonly hold: (email: string, answer: ShownAnswer) => HeldAnswer;
}
