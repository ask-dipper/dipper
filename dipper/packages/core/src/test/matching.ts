// For an expectation inside an object: text that matches. Bun types its own matchers as any.
import { expect } from "bun:test";

export const matching = (pattern: RegExp): unknown => expect.stringMatching(pattern);
