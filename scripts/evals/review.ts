// What a person needs to review without requiring any exact wording from the agent.
import type { HistoryItem, OpenQuestions } from "@dipper/agent";
import type { RunRecord } from "./checks.ts";

export interface ReviewTurn {
  readonly history: readonly HistoryItem[];
  readonly pending: readonly OpenQuestions[];
  readonly commands: readonly {
    readonly name: string;
    readonly input: unknown;
    readonly outcome: "ok" | "error";
    readonly error?: { readonly code: string; readonly message: string };
  }[];
  readonly stopped?: string;
}

export function reviewOf(record: RunRecord): ReviewTurn[] {
  const first: ReviewTurn = {
    history: record.history ?? [],
    pending: record.asked,
    commands: record.commands.map(({ command, input, envelope }) => ({
      name: command,
      input,
      ...(envelope.ok ? { outcome: "ok" } : { outcome: "error", error: envelope.error }),
    })),
    ...(record.stopped === undefined ? {} : { stopped: record.stopped }),
  };
  return [first, ...(record.followUp === undefined ? [] : reviewOf(record.followUp))];
}
