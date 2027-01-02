import test from "node:test";
import assert from "node:assert/strict";
import worker from "./index.ts";

const password = crypto.randomUUID();
const env = {
  SITE_PASSWORD: password,
  SENDS: { limit: async () => ({ success: true }) },
  ASSETS: {
    fetch: async () => new Response("private", { headers: { "Cache-Control": "public" } }),
  },
};
function visit(path, options = {}, bindings = env) {
  return worker.fetch(new Request("https://askdipper.com" + path, options), bindings);
}
function login(value, bindings, headers = {}) {
  const body = new URLSearchParams({ password: value }).toString();
  return visit(
    "/login",
    {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Length": String(body.length),
        Origin: "https://askdipper.com",
        ...headers,
      },
    },
    bindings,
  );
}

test("anonymous visitors cannot fetch marketing or submit interest", async () => {
  for (const path of ["/", "/index.html", "/assets/app.js", "/thanks", "/api/interest"]) {
    const response = await visit(path);
    assert.equal(response.status, 401);
    assert.match(await response.text(), /type="password"/);
  }
  assert.equal((await visit("/privacy")).status, 200);
  assert.equal((await login("wrong")).status, 401);
  assert.equal((await login(password, { ...env, SITE_PASSWORD: undefined })).status, 401);
  assert.equal(
    (await login(password, { ...env, SENDS: { limit: async () => ({ success: false }) } })).status,
    429,
  );
});

test("only a valid session opens private assets and rotating the password revokes it", async () => {
  const response = await login(password);
  assert.equal(response.status, 303);
  const cookie = response.headers.get("Set-Cookie").split(";")[0];
  const options = { headers: { cookie } };
  const asset = await visit("/assets/app.js", options);
  assert.equal(await asset.text(), "private");
  assert.match(asset.headers.get("Cache-Control"), /no-store/);
  assert.equal((await visit("/", { headers: { cookie: cookie + "x" } })).status, 401);
  assert.equal(
    (await visit("/", options, { ...env, SITE_PASSWORD: crypto.randomUUID() })).status,
    401,
  );
});

test("a form sent after the session ends is told to sign in again, in words its script can show", async () => {
  const response = await visit("/api/interest", {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  assert.equal(response.status, 401);
  assert.match((await response.json()).message, /sign in/);
});

test("one IPv6 network can’t get more tries by changing its address", async () => {
  const keys = [];
  const SENDS = {
    limit: async ({ key }) => {
      keys.push(key);
      return { success: false };
    },
  };
  for (const ip of [
    "2001:db8:0:7:1:2:3:4",
    "2001:db8:0:7::9",
    "2001:db8:0:8::9",
    "2001:db8::1",
    "203.0.113.5",
    "203.0.113.6",
  ]) {
    await login("wrong", { ...env, SENDS }, { "CF-Connecting-IP": ip });
  }
  assert.equal(keys[0], keys[1]);
  assert.equal(new Set(keys).size, 5);
});

test("the form keeps what people send, and turns down other sites and bad fields", async () => {
  const cookie = (await login(password)).headers.get("Set-Cookie").split(";")[0];
  const saved = [];
  const DB = {
    prepare: () => ({ bind: (...values) => ({ run: async () => void saved.push(values) }) }),
  };
  const send = (fields, headers = {}) => {
    const body = new URLSearchParams(fields).toString();
    return visit(
      "/api/interest",
      {
        method: "POST",
        body,
        headers: {
          cookie,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": String(body.length),
          "Sec-Fetch-Site": "same-origin",
          ...headers,
        },
      },
      { ...env, DB },
    );
  };
  const email = "ada@example.com";
  assert.equal((await send({ email }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await send({ email: "ada@example" })).status, 400);
  const long = await send({ email, note: "x".repeat(2001) });
  assert.equal(long.status, 400);
  assert.match((await long.json()).message, /note is too long/);
  assert.equal((await send({ email, website: "bot" })).status, 200);
  assert.deepEqual(saved, []);
  // A browser sends each line break as two characters, which mustn't count against the limit.
  const note = "a\r\n".repeat(999) + "ab";
  assert.equal((await send({ email, brand: " Acme\u202e ", note })).status, 200);
  assert.deepEqual(saved, [[email, "Acme", note.replaceAll("\r", "")]]);
});
