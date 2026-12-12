import { expect, mock, test } from "bun:test";

test("checks the arguments and the number of calls, including asymmetric matchers", () => {
  const send = mock();
  expect(send).not.toHaveBeenCalledExactlyOnceWith("hello");
  send("hello", 5);
  expect(send).toHaveBeenCalledExactlyOnceWith("hello", expect.any(Number));
  expect(send).not.toHaveBeenCalledExactlyOnceWith("hello");
  send("hello", 5);
  expect(send).not.toHaveBeenCalledExactlyOnceWith("hello", 5);
});
