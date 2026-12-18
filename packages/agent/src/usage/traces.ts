// An agent run as steps for the host's tracing (concept/measurement.md#errors-logs-and-traces).
// Pi Durable and pi-ai report their work as spans with IDs, names, and counts, never content.
// This keeps three kinds and names them by OpenTelemetry's generative AI conventions: a run,
// from the message that starts it, each AI model call, and each tool call. Every other span is
// left out, and the spans under it sit under the nearest step kept. Each attribute a step gets is
// listed here, so one Pi adds later stays out until it is listed too.
import type {
  SpanAttributes,
  SpanOptions,
  SpanStatus,
  TelemetryCarrier,
  TelemetryContext,
  TelemetryPropagation,
  TelemetrySpan,
} from "@earendil-works/pi-telemetry";
import type { Step, StepAttributes, StepCarrier, StepTracer } from "../types.ts";
import type { RoutingRecord } from "../conversations/docs.ts";

type Kind = "agent" | "chat" | "tool";

const OPS: Record<Kind, string> = {
  agent: "gen_ai.invoke_agent",
  chat: "gen_ai.chat",
  tool: "gen_ai.execute_tool",
};

/** The kind of step a Pi span becomes, or undefined for one left out. */
function kindOf({ name, attributes = {} }: SpanOptions): Kind | undefined {
  if (name === "pi.durable.submit" && attributes["submission.type"] === "input") {
    return "agent";
  }
  if (name === "pi.ai.request") {
    return "chat";
  }
  if (name === "pi.durable.phase" && attributes["task.name"] === "pi.tool") {
    return "tool";
  }
  return undefined;
}

const numberOf = (value: unknown): number => (typeof value === "number" ? value : 0);
const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** An AI model call's model, tokens, and cost. pi-ai counts input without the cached part. */
function chatAttributes(pi: SpanAttributes): StepAttributes {
  const cacheRead = numberOf(pi["usage.cache_read"]);
  const cacheWrite = numberOf(pi["usage.cache_write"]);
  const input = numberOf(pi["usage.input"]) + cacheRead + cacheWrite;
  const output = numberOf(pi["usage.output"]);
  return {
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": textOf(pi["provider"]) ?? "unknown",
    "gen_ai.request.model": textOf(pi["model"]) ?? "unknown",
    "gen_ai.usage.input_tokens": input,
    "gen_ai.usage.output_tokens": output,
    "gen_ai.usage.total_tokens": input + output,
    "gen_ai.usage.cache_read.input_tokens": cacheRead,
    "gen_ai.usage.cache_creation.input_tokens": cacheWrite,
    "gen_ai.cost.total_tokens": numberOf(pi["cost.total"]),
  };
}

/** A tool call's tool, and the command it ran with whether it worked (tools/commands.ts). */
function toolAttributes(pi: SpanAttributes): StepAttributes {
  const tool = textOf(pi["tool.name"]);
  const command = textOf(pi["dipper.command"]);
  const ok = pi["dipper.ok"];
  const code = textOf(pi["dipper.error_code"]);
  return {
    "gen_ai.operation.name": "execute_tool",
    ...(tool === undefined ? {} : { "gen_ai.tool.name": tool }),
    ...(command === undefined ? {} : { "dipper.command": command }),
    ...(typeof ok === "boolean" ? { "dipper.ok": ok } : {}),
    ...(code === undefined ? {} : { "dipper.error_code": code }),
  };
}

function routingAttributes(routing: RoutingRecord | undefined): StepAttributes {
  if (routing === undefined) {
    return {};
  }
  return {
    "dipper.router.cohort": routing.cohort,
    "dipper.router.tier": routing.tier,
    "dipper.router.model": routing.model,
    "dipper.router.baseline_model": routing.baselineModel,
    ...(routing.probability === undefined
      ? {}
      : { "dipper.router.probability": routing.probability }),
    ...(routing.fallback === true ? { "dipper.router.fallback": true } : {}),
  };
}

function attributesOf(
  kind: Kind,
  pi: SpanAttributes,
  routingOf?: (conversationId: string) => RoutingRecord | undefined,
): StepAttributes {
  if (kind === "agent") {
    const conversation = pi["conversation.id"];
    const id = typeof conversation === "number" ? String(conversation) : undefined;
    return {
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.agent.name": "dipper",
      ...(id === undefined ? {} : { "dipper.conversation_id": id }),
      ...routingAttributes(id === undefined ? undefined : routingOf?.(id)),
    };
  }
  return kind === "chat" ? chatAttributes(pi) : toolAttributes(pi);
}

function nameOf(kind: Kind, pi: SpanAttributes): string {
  if (kind === "agent") {
    return "invoke_agent dipper";
  }
  if (kind === "chat") {
    return `chat ${textOf(pi["model"]) ?? "unknown"}`;
  }
  return `execute_tool ${textOf(pi["dipper.command"]) ?? textOf(pi["tool.name"]) ?? "unknown"}`;
}

/** A failure's fixed code, such as provider_error or task_faulted. Its message is words. */
function codeOf(status: SpanStatus): string {
  const name = status.status === "error" ? status.error?.name : undefined;
  return name !== undefined && /^[a-z_]+$/.test(name) ? name : "error";
}

/** What every span handed to Pi shares. */
interface Tracing {
  readonly propagation: TelemetryPropagation;
  /** Where each span handed to Pi sits, for the work Pi keeps to run later under it. */
  readonly carriers: WeakMap<TelemetryContext, StepCarrier>;
  readonly start: <T>(
    options: SpanOptions,
    parent: StepCarrier | undefined,
    callback: (span: TelemetrySpan) => T | Promise<T>,
  ) => Promise<T>;
}

/** Links and events, which steps don't keep. */
const ignored = (): undefined => undefined;

/**
 * A span left out: what starts under it starts under the nearest step kept, or a new trace
 * without one.
 */
function passedSpan(tracing: Tracing, parent: StepCarrier | undefined): TelemetrySpan {
  const span: TelemetrySpan = {
    propagation: tracing.propagation,
    startSpan: async (options, callback) => tracing.start(options, parent, callback),
    addLink: ignored,
    addEvent: ignored,
    setAttributes: ignored,
    setStatus: ignored,
  };
  if (parent !== undefined) {
    tracing.carriers.set(span, parent);
  }
  return span;
}

/** A span kept as a step, which records nothing once `settle` is called. */
function keptSpan(
  tracing: Tracing,
  kind: Kind,
  step: Step,
  pi: SpanAttributes,
  routingOf?: (conversationId: string) => RoutingRecord | undefined,
): { readonly span: TelemetrySpan; readonly settle: () => void } {
  const state = { settled: false, failed: false };
  const fail = (code: string): void => {
    if (!state.failed) {
      state.failed = true;
      step.fail(code);
    }
  };
  const span: TelemetrySpan = {
    propagation: tracing.propagation,
    startSpan: async (options, callback) => tracing.start(options, step.carrier, callback),
    addLink: ignored,
    addEvent: ignored,
    setAttributes: (attributes) => {
      if (state.settled) {
        return;
      }
      Object.assign(pi, attributes);
      step.set(attributesOf(kind, pi, routingOf));
      step.rename(nameOf(kind, pi));
      const code = pi["dipper.error_code"];
      if (pi["dipper.ok"] === false && typeof code === "string") {
        fail(code);
      }
    },
    setStatus: (status) => {
      if (!state.settled && status.status === "error") {
        fail(codeOf(status));
      }
    },
  };
  tracing.carriers.set(span, step.carrier);
  return { span, settle: () => (state.settled = true) };
}

/** Pi's telemetry, sending an agent run's steps to the host's tracer. */
export function stepTelemetry(
  tracer: StepTracer,
  routingOf?: (conversationId: string) => RoutingRecord | undefined,
): TelemetryContext {
  const carriers = new WeakMap<TelemetryContext, StepCarrier>();
  const tracing: Tracing = {
    carriers,
    propagation: {
      inject: (context): TelemetryCarrier | undefined => {
        const carrier = carriers.get(context);
        return carrier === undefined ? undefined : { ...carrier };
      },
      // A carrier the tracer doesn't know starts a new trace, as no carrier does.
      extract: (carrier) => passedSpan(tracing, carrier),
    },
    start: async (options, parent, callback) => {
      const kind = kindOf(options);
      if (kind === undefined) {
        return callback(passedSpan(tracing, parent));
      }
      const pi = { ...options.attributes };
      const start = {
        name: nameOf(kind, pi),
        op: OPS[kind],
        attributes: attributesOf(kind, pi, routingOf),
      };
      return tracer.step(start, parent, async (step) => {
        const kept = keptSpan(tracing, kind, step, pi, routingOf);
        try {
          return await callback(kept.span);
        } finally {
          kept.settle();
        }
      });
    },
  };
  return passedSpan(tracing, undefined);
}
