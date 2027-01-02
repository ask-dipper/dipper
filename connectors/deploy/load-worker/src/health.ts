// Fails unless every load's socket answers with its status.
import { connect } from "node:net";
import { text } from "node:stream/consumers";

const sources = (process.env.LOADS ?? "").split(",");
for (const source of sources) {
  const socket = connect(`${process.env.LOAD_CONTROL ?? "/control"}/${source}/worker.sock`);
  socket.setTimeout(6000, () => socket.destroy(new Error("No answer")));
  socket.write('{"op":"status"}\n');
  const answer = JSON.parse(await text(socket)) as { value?: { schedules?: unknown } };
  if (answer.value?.schedules === undefined) throw new Error(`${source} isn't ready`);
}
