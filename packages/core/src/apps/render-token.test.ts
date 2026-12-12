// Render tokens: short-lived, read-only, scoped tokens signed with a key derived from
// DIPPER_AUTH_SECRET.
import { describe, expect, it } from "bun:test";
import {
  RENDER_TOKEN_LIFETIME_S,
  signRenderToken,
  verifyRenderToken,
  type RenderClaims,
} from "./render-token.ts";

const SECRET = "a-secret-with-at-least-thirty-two-characters";
const OTHER_SECRET = "another-secret-with-at-least-thirty-two-chars";
const BASE_MS = Date.parse("2026-04-01T12:00:00Z");
const at = (offsetSeconds: number) => () => new Date(BASE_MS + offsetSeconds * 1000);

describe("render tokens", () => {
  it("signs and verifies an app-scoped token", () => {
    const claims: RenderClaims = {
      email: "sam@acme.com",
      scope: { kind: "app", app: "weekly-sales" },
    };
    const token = signRenderToken(SECRET, claims, at(0));
    expect(verifyRenderToken(SECRET, token, at(0))).toEqual(claims);
    expect(verifyRenderToken(SECRET, token, at(RENDER_TOKEN_LIFETIME_S - 1))).toEqual(claims);
  });

  it("signs and verifies an answer-scoped token", () => {
    const claims: RenderClaims = {
      email: "maya@acme.com",
      scope: { kind: "answer", conversation: "conv-123", callId: "call-1" },
    };
    const token = signRenderToken(SECRET, claims, at(0));
    expect(verifyRenderToken(SECRET, token, at(10))).toEqual(claims);
  });

  it("rejects an expired token", () => {
    const token = signRenderToken(
      SECRET,
      { email: "sam@acme.com", scope: { kind: "app", app: "weekly-sales" } },
      at(0),
    );
    expect(verifyRenderToken(SECRET, token, at(RENDER_TOKEN_LIFETIME_S))).toBeUndefined();
    expect(verifyRenderToken(SECRET, token, at(RENDER_TOKEN_LIFETIME_S + 60))).toBeUndefined();
  });

  it("rejects a token signed with another secret", () => {
    const token = signRenderToken(
      SECRET,
      { email: "sam@acme.com", scope: { kind: "app", app: "weekly-sales" } },
      at(0),
    );
    expect(verifyRenderToken(OTHER_SECRET, token, at(0))).toBeUndefined();
  });

  it("rejects tampered payloads, tampered signatures, and malformed strings", () => {
    const token = signRenderToken(
      SECRET,
      { email: "sam@acme.com", scope: { kind: "app", app: "weekly-sales" } },
      at(0),
    );
    const [body, sig] = token.split(".");
    const tamperedBody = Buffer.from(
      JSON.stringify({
        email: "maya@acme.com",
        scope: { kind: "app", app: "weekly-sales" },
        iat: Math.floor(BASE_MS / 1000),
        exp: Math.floor(BASE_MS / 1000) + RENDER_TOKEN_LIFETIME_S,
      }),
    ).toString("base64url");
    expect(verifyRenderToken(SECRET, `${tamperedBody}.${sig ?? ""}`, at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, `${body ?? ""}.${sig ?? ""}a`, at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, "not-a-token", at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, "", at(0))).toBeUndefined();
    expect(verifyRenderToken(SECRET, "a.b.c", at(0))).toBeUndefined();
  });
});
