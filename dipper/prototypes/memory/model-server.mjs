// A scripted stand-in for an AI provider (openai-completions). A user message that holds
// [[{"command": ..., "input": ...}]] makes the agent run that command, then answer in words.
import { createServer } from "node:http";

const ANSWER = "Orders rose this week, led by the online store. ".repeat(12);

const textOf = ({ content }) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");

export function startModelServer(port = 9797) {
  let asked = 0;
  const refusals = new Map();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const body = chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const { model = "large", messages = [] } = body;
      asked += 1;
      const last = messages.at(-1);
      // The first script in a chat is refused with the rules to read, and a model then tries again.
      const asked1 = messages.findLastIndex(({ role }) => role === "user");
      const tools = messages.slice(asked1 + 1).filter(({ role }) => role === "tool");
      const wanted = /\[\[(\{[\s\S]*\})\]\]/.exec(textOf(messages[asked1] ?? {}))?.[1];
      const refused = tools.length === 1 && last?.role === "tool" && wanted?.includes("code_run") && !/printed/.test(textOf(last));
      if (refused) refusals.set(textOf(last).slice(0, 400), (refusals.get(textOf(last).slice(0, 400)) ?? 0) + 1);
      const mark = tools.length === 0 || refused ? wanted : undefined;
      const base = { id: `c${asked}`, object: "chat.completion.chunk", created: 1, model };
      const say = (event) => response.write(`data: ${JSON.stringify(event)}\n\n`);
      const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 };
      if (body.stream !== true) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ ...base, object: "chat.completion", usage,
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "OK" } }] }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (mark !== undefined) {
        const { tool = "run_command", ...args } = JSON.parse(mark);
        say({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [
          { index: 0, id: `call_${asked}`, type: "function", function: { name: tool, arguments: JSON.stringify(args) } }] } }] });
        say({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage });
      } else {
        for (const word of ANSWER.match(/\S+\s*/g)) {
          say({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: word } }] });
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        say({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
      }
      response.end("data: [DONE]\n\n");
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve({ close: () => server.close(), asked: () => asked, refusals }));
  });
}
