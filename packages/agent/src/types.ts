// The package's public types. None of them names a Pi type, so the web server and the CLI can use
// them without importing Pi (concept/agent-runtime.md#constraints).
import type { CapAlert, Envelope } from "@dipper/core";
import type { ApprovalMode, Speed, ThinkingLevel } from "./browser.ts";
export type { AgentEvent } from "./browser.ts";

/** Options when starting a new conversation. */
export interface CreateConversationOptions {
  readonly model?: string;
  readonly title?: string | undefined;
  readonly speed?: Speed | undefined;
  readonly thinking?: ThinkingLevel | undefined;
  /** How the conversation settles a write that asks first. Left out, the workspace's default. */
  readonly approval?: ApprovalMode | undefined;
}

/**
 * A command the agent ran for a person, with its input and what came back, for the evals to check
 * (concept/evals.md). It holds the person's data, so a host never logs or keeps it.
 */
export interface CommandRun {
  /** The command's name as the AI model wrote it, such as query.run. It may name no command. */
  readonly command: string;
  readonly input: unknown;
  readonly envelope: Envelope;
}

/** AI model use in US dollars at list price, and tokens (concept/models-and-usage.md). */
export interface UsageTotals {
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/**
 * A month's AI model spend crossed a line: 80% or 100% of the client's fair-use amount, or its
 * ceiling. The host logs it (concept/models-and-usage.md#caps).
 */
export interface UsageAlert {
  readonly alert: CapAlert;
  /** The month, in the client's time zone, such as 2026-11. */
  readonly month: string;
  /** The month's spend so far, in US dollars. */
  readonly spentUsd: number;
  readonly fairUseUsd: number;
  readonly ceilingUsd: number;
}

/** Why an answer wasn't accepted, such as "Already answered by maya@acme.com." */
export type AnswerOutcome =
  | { readonly ok: true }
  /** `closed` when the questions aren't open any more, as after an earlier answer. */
  | { readonly ok: false; readonly message: string; readonly closed?: true };

/**
 * What taking back a message did: `withdrawn` before the agent read it, `read` once it had, and
 * `missing` when the conversation holds no message sent with that ID.
 */
export type WithdrawOutcome = "withdrawn" | "read" | "missing";

/** A step's facts: names, counts, and flags, never words. */
export type StepAttributes = Readonly<Record<string, string | number | boolean>>;

/**
 * Where a step sits, as the host's tracing writes it down, such as W3C trace context headers. The
 * agent keeps it with the run's work, so a run a later process resumes stays in the same trace.
 */
export type StepCarrier = Readonly<Record<string, string>>;

/** A step as it starts: its name, its kind as OpenTelemetry's AI conventions name it, and facts. */
interface StepStart {
  readonly name: string;
  /** gen_ai.invoke_agent for a run, gen_ai.chat for an AI model call, gen_ai.execute_tool for a tool call. */
  readonly op: string;
  readonly attributes: StepAttributes;
}

/** A step under way. */
export interface Step {
  /** Where the step sits, for the steps under it. */
  readonly carrier: StepCarrier;
  rename(name: string): void;
  /** Adds facts, replacing any of the same name. */
  set(attributes: StepAttributes): void;
  /** Marks the step failed, with a fixed code such as provider_error or unknown_command. */
  fail(code: string): void;
}

/**
 * Where the agent's runs go as traces (concept/measurement.md#errors-logs-and-traces): each run,
 * AI model call, and tool call is a step, with its name, AI model, tokens, cost, duration, and
 * error, and never a prompt, answer, argument, or result.
 */
export interface StepTracer {
  /**
   * Runs `run` inside a new step, under the step `parent` names, or at the start of a new trace
   * without one, and ends the step when `run` settles. Calls `run` before it returns.
   */
  step<T>(
    start: StepStart,
    parent: StepCarrier | undefined,
    run: (step: Step) => T | Promise<T>,
  ): Promise<T>;
}
