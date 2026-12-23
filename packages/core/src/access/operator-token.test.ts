// The operator credential: signed with a key derived from DIPPER_AUTH_SECRET for this one use.
import { describe, expect, it } from "bun:test";
import { signRenderToken, verifyRenderToken } from "../apps/render-token.ts";
import {
  OPERATOR_TOKEN_LIFETIME_S,
  signOperatorToken,
  verifyOperatorToken,
} from "./operator-token.ts";

const SECRET = "a-secret-with-at-least-thirty-two-characters";
const OTHER_SECRET = "another-secret-with-at-least-thirty-two-chars";
const BASE_MS = Date.parse("2026-04-01T12:00:00Z");
const at = (offsetSeconds: number) => () => new Date(BASE_MS + offsetSeconds * 1000);

describe("operator credentials", () => {
  const token = signOperatorToken(SECRET, "sam@acme.com", at(0));

  it("name the person for one minute", () => {
    expect(verifyOperatorToken(SECRET, token, at(0))).toEqual({ email: "sam@acme.com" });
    const last = at(OPERATOR_TOKEN_LIFETIME_S - 1);
    expect(verifyOperatorToken(SECRET, token, last)).toEqual({ email: "sam@acme.com" });
    expect(verifyOperatorToken(SECRET, token, at(OPERATOR_TOKEN_LIFETIME_S))).toBeUndefined();
    expect(verifyOperatorToken(SECRET, token, at(-60))).toBeUndefined();
  });

  it("are refused under another secret or once changed", () => {
    expect(verifyOperatorToken(OTHER_SECRET, token, at(0))).toBeUndefined();
    const [prefix = "", body = "", signature = ""] = token.split(".");
    const maya = Buffer.from(
      Buffer.from(body, "base64url").toString("utf8").replace("sam@", "eve@"),
    ).toString("base64url");
    for (const changed of [
      `${prefix}.${maya}.${signature}`,
      `${prefix}.${body}.${signature.slice(1)}`,
      `other.${body}.${signature}`,
      `${body}.${signature}`,
      `${token}.more`,
      "",
    ]) {
      expect(verifyOperatorToken(SECRET, changed, at(0))).toBeUndefined();
    }
  });

  it("and render tokens can't stand in for each other", () => {
    const scope = { kind: "app" as const, app: "weekly-sales" };
    const render = signRenderToken(SECRET, { email: "sam@acme.com", scope }, at(0));
    expect(verifyOperatorToken(SECRET, render, at(0))).toBeUndefined();
    expect(verifyOperatorToken(SECRET, `dipperop.${render}`, at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, token, at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, token.slice("dipperop.".length), at(0))).toBeUndefined();
  });
});
