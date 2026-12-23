import { expect, test } from "bun:test";
import { signRenderToken } from "../apps/render-token.ts";
import { signOperatorToken, verifyOperatorToken } from "./operator-token.ts";

const secret = "a-secret-of-at-least-32-characters";
const now = new Date("2026-03-01T12:00:00Z");
const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

test("an operator token names its email for one minute", () => {
  const token = signOperatorToken(secret, "sam@acme.com", now);
  expect(verifyOperatorToken(secret, token, now)).toBe("sam@acme.com");
  expect(verifyOperatorToken(secret, token, later(59))).toBe("sam@acme.com");
  expect(verifyOperatorToken(secret, token, later(60))).toBeUndefined();
  expect(verifyOperatorToken(secret, token, later(-60))).toBeUndefined();
});

test("a changed, foreign or malformed operator token is refused", () => {
  const token = signOperatorToken(secret, "sam@acme.com", now);
  const [, signature] = token.split(".");
  const body = Buffer.from(JSON.stringify({ email: "dev@acme.com", iat: 1, exp: 61 }));
  expect(
    verifyOperatorToken(secret, `${body.toString("base64url")}.${signature ?? ""}`, now),
  ).toBeUndefined();
  expect(verifyOperatorToken(`${secret}!`, token, now)).toBeUndefined();
  for (const bad of ["", ".", "a.b", `${token}.x`, `${token}=`]) {
    expect(verifyOperatorToken(secret, bad, now)).toBeUndefined();
  }
});

test("another signed token of Dipper's can't stand in for an operator token", () => {
  const render = signRenderToken(
    secret,
    { email: "sam@acme.com", scope: { kind: "app", app: "weekly-sales" } },
    () => now,
  );
  expect(verifyOperatorToken(secret, render, now)).toBeUndefined();
});
