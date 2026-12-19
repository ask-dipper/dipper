import { expect, it } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { createChatSession } from "./chat-session.ts";

it("retries an earlier follow-up with its own request ID and page after a later send succeeds", async () => {
  const pending = Promise.withResolvers<undefined>();
  const failed = Promise.withResolvers<undefined>();
  const ids: string[] = [];
  let captures = 0;
  const session = createChatSession({
    api: fakeChatApi({
      send: async (_id, message) => {
        ids.push(message.requestId);
        if (message.text === "first" && ids.length === 2) {
          await pending.promise;
        }
      },
    }),
    host: {
      pageContext: () => {
        captures += 1;
        return undefined;
      },
    },
  });
  const unsubscribe = session.subscribe(() => {
    if (session.getSnapshot().retry !== undefined) {
      failed.resolve(undefined);
    }
  });
  try {
    session.select("c1");
    session.send({ text: "start" });
    session.send({ text: "first" });
    session.send({ text: "second" });
    pending.reject(new Error("response lost"));
    await failed.promise;
    session.getSnapshot().retry?.();
    expect(ids).toHaveLength(4);
    expect(ids[3]).toBe(ids[1]);
    expect(captures).toBe(3);
  } finally {
    unsubscribe();
    session.dispose();
  }
});
