import { expect, it } from "bun:test";
import { inputOf, sourceOf, toolName, TYPED_COMMANDS } from "./command-names.ts";

it("reads the same command and input through a typed tool or the generic runner", () => {
  const input = { input: "keep this field" };
  for (const command of TYPED_COMMANDS) {
    const typed = { name: toolName(command), arguments: input };
    const generic = { name: "run_command", arguments: { command, input } };
    expect(sourceOf(typed)).toBe(command);
    expect(sourceOf(generic)).toBe(command);
    expect(inputOf(typed)).toBe(input);
    expect(inputOf(generic)).toBe(input);
  }
});

it("keeps missing input and uses the tool name when no command can be read", () => {
  const call = { name: "run_command", arguments: { command: false } };
  expect(inputOf(call)).toBeUndefined();
  expect(sourceOf(call)).toBe("run_command");
  expect(sourceOf({ name: "ask_together", arguments: {} })).toBe("ask_together");
});
