// A stand-in for an AI provider's server on this machine, in the two formats admins may add, for
// tests of where a request goes, with which key, and what its use costs.
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { onTestFinished } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";

interface Asked {
  readonly path: string;
  readonly model: string;
  readonly headers: IncomingHttpHeaders;
}

/** What the server says to one request: words, a call of a tool, or an HTTP error. */
type Reply =
  | { readonly text: string }
  | { readonly tool: string }
  | { readonly status: number; readonly body: string };

export interface ModelServer {
  readonly origin: string;
  readonly asked: Asked[];
  /** Replies to the next requests in order. After them, or with none, it says OK. */
  readonly replies: ((asked: Asked) => Reply | Promise<Reply>)[];
}

const Body = Type.Object({ model: Type.String() });

const events = (response: ServerResponse, list: readonly object[]): void => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of list) {
    const named = "type" in event && typeof event.type === "string" ? `event: ${event.type}\n` : "";
    response.write(`${named}data: ${JSON.stringify(event)}\n\n`);
  }
};

function completions(response: ServerResponse, model: string, reply: Reply): void {
  const delta =
    "tool" in reply
      ? {
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: reply.tool, arguments: "{}" },
            },
          ],
        }
      : { content: "text" in reply ? reply.text : "" };
  const chunk = { id: "c1", object: "chat.completion.chunk", created: 1, model };
  events(response, [
    { ...chunk, choices: [{ index: 0, delta: { role: "assistant", ...delta } }] },
    {
      ...chunk,
      choices: [{ index: 0, delta: {}, finish_reason: "tool" in reply ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
    },
  ]);
  response.end("data: [DONE]\n\n");
}

function messages(response: ServerResponse, model: string, reply: Reply): void {
  const usage = { input_tokens: 1000, output_tokens: 100 };
  events(response, [
    {
      type: "message_start",
      message: { id: "m1", type: "message", role: "assistant", model, content: [], usage },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "text" in reply ? reply.text : "" },
    },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage },
    { type: "message_stop" },
  ]);
  response.end();
}

/** Starts the server, and stops it once the test ends. */
export async function startModelServer(): Promise<ModelServer> {
  const asked: Asked[] = [];
  const replies: ModelServer["replies"] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const { model } = Value.Parse(Body, body);
      const { url = "", headers } = request;
      const [path = ""] = url.split("?");
      const one = { path, model, headers };
      asked.push(one);
      void Promise.resolve(replies.shift()?.(one) ?? { text: "OK" }).then((reply) => {
        if ("status" in reply) {
          response.writeHead(reply.status, { "content-type": "application/json" }).end(reply.body);
        } else if (path.endsWith("/messages")) {
          messages(response, model, reply);
        } else {
          completions(response, model, reply);
        }
      });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { origin: `http://127.0.0.1:${String(port)}`, asked, replies };
}
