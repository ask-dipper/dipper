// What a query says when Cube starts its reply and never finishes it.
import { createServer } from "node:http";
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { NoReply } from "../upstream.ts";
import { loadMembers } from "./client.ts";

/** A Cube that sends the start of each reply, then drops the connection. */
async function startCut() {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json", "content-length": "1000" });
    response.write('{"cubes":[', () => {
      response.destroy();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    asked,
    cube: { apiUrl: `http://127.0.0.1:${String(port)}/cubejs-api/v1`, secret: "test" },
    [Symbol.dispose]: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

it("says Cube can't be reached when its reply is cut off, once it has asked again", async () => {
  using cut = await startCut();
  const failed = await rejectionOf(loadMembers(cut.cube, ["everyone"]));
  expect(failed).toBeInstanceOf(NoReply);
  expect(failed).toMatchObject({ message: `Can't reach Cube at ${cut.cube.apiUrl}.` });
  expect(cut.asked).toHaveLength(2);
});
