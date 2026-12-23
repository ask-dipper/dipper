// Anthropic's API for tests, as a stand-in for fetch: it accepts the keys it is given, refuses any
// other as the real one does, quoting the key back, and answers each message with the same text.
const API = "https://api.anthropic.com/";

const start = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "fake",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 20, output_tokens: 1 },
  },
};

function answerWith(text: string): Response {
  const events = [
    start,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    },
    { type: "message_stop" },
  ];
  const body = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  return new Response(body.join(""), { headers: { "content-type": "text/event-stream" } });
}

/** A fetch that answers Anthropic's address itself and passes everything else to `real`. */
export function fakeAnthropic(
  keys: ReadonlySet<string>,
  text: string,
  real: typeof globalThis.fetch = globalThis.fetch,
): typeof globalThis.fetch {
  const fake = async (...[input, init]: Parameters<typeof real>): Promise<Response> => {
    const request = new Request(input, init);
    if (!request.url.startsWith(API)) {
      return real(input, init);
    }
    const key = request.headers.get("x-api-key") ?? "";
    if (keys.has(key)) {
      return answerWith(text);
    }
    const error = { type: "authentication_error", message: `invalid x-api-key: ${key}` };
    return Response.json({ type: "error", error }, { status: 401 });
  };
  return Object.assign(fake, real);
}
