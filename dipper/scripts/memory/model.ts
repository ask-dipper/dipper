// A stand-in for an AI provider, so a chat costs nothing and always does the same. A message
// holding [[{"tool": "query_run", ...input}]] makes it call that tool, then answer in words.
import { createServer, type Server } from "node:http";
import { text } from "node:stream/consumers";
import Type from "typebox";
import { Value } from "typebox/value";

const Asked = Type.Object({
  model: Type.String(),
  messages: Type.Array(Type.Object({ role: Type.String(), content: Type.Unknown() })),
});
const Call = Type.Object({ tool: Type.String() });

const ANSWER = "Orders rose this week, led by the online store. ".repeat(12);
const USAGE = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 };

/** The call the person's last message asks for, unless a tool has answered it already. */
function callIn(body: string): { name: string; arguments: string } | undefined {
  const { messages } = Value.Parse(Asked, JSON.parse(body));
  const last = messages.findLastIndex(({ role }) => role === "user");
  if (messages.slice(last).some(({ role }) => role === "tool")) {
    return undefined;
  }
  const said = messages[last]?.content;
  const words =
    typeof said === "string"
      ? said
      : Value.Parse(Words, said)
          .map((each) => each.text)
          .join("");
  const wanted = /\[\[(\{.*\})\]\]/su.exec(words)?.[1];
  if (wanted === undefined) {
    return undefined;
  }
  const { tool, ...input } = Value.Parse(Call, JSON.parse(wanted));
  return { name: tool, arguments: JSON.stringify(input) };
}
const Words = Type.Array(Type.Object({ text: Type.String({ default: "" }) }));

/** Answers in the openai-completions format, at the address the workflow adds to Acme. */
export function startModel(port = 9797): Server {
  const server = createServer((request, response) => {
    void text(request).then((body) => {
      const call = callIn(body);
      const delta =
        call === undefined
          ? { content: ANSWER }
          : { tool_calls: [{ index: 0, id: "call_1", type: "function", function: call }] };
      const chunk = { id: "c1", object: "chat.completion.chunk", created: 1, model: "large" };
      const events = [
        { ...chunk, choices: [{ index: 0, delta: { role: "assistant", ...delta } }] },
        {
          ...chunk,
          choices: [
            { index: 0, delta: {}, finish_reason: call === undefined ? "stop" : "tool_calls" },
          ],
          usage: USAGE,
        },
      ];
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        [...events.map((event) => JSON.stringify(event)), "[DONE]"]
          .map((data) => `data: ${data}\n\n`)
          .join(""),
      );
    });
  });
  return server.listen(port, "127.0.0.1");
}
