import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "bun:test";
import { sseWriter } from "./sse-writer.ts";

it("sends events in order after a blocked write drains and skips queued keep-alives", () => {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  const write = vi.spyOn(response, "write").mockReturnValueOnce(false).mockReturnValue(true);
  const stream = sseWriter(response);

  stream.write("initial");
  expect(write).not.toHaveBeenCalled();
  stream.start();
  stream.write("second");
  stream.write("keep-alive", false);
  stream.write("third");
  expect(write.mock.calls).toEqual<[string][]>([["initial"]]);

  response.emit("drain");
  expect(write.mock.calls).toEqual<[string][]>([["initial"], ["second"], ["third"]]);
  response.emit("close");
  stream.write("late");
  expect(write).toHaveBeenCalledTimes(3);
});

it("closes a client with an overfull event queue so it can reconnect", () => {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  const write = vi.spyOn(response, "write").mockReturnValue(false);
  const destroy = vi.spyOn(response, "destroy");
  const stream = sseWriter(response);
  stream.start();
  stream.write("initial");
  stream.write("é".repeat(1024 * 1024));
  expect(destroy).toHaveBeenCalledOnce();
  expect(stream.closed()).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});
