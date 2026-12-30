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
function login(value, bindings) {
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
