import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.js";
import { database, testEnv, seedSession } from "./helpers.js";

test("edge-classified Tor is denied before login, recovery, report access, and API bearer authentication", async (t) => {
  const db = database();
  t.after(() => db.close());
  const env = { ...testEnv(db), NETWORK_POLICY: "cloudflare-tor" },
    app = createApp();
  const session = await seedSession(db);
  async function request(path, cf, method = "GET", extra = {}) {
    const request = new Request(env.APP_ORIGIN + path, {
      method,
      headers: {
        Origin: env.APP_ORIGIN,
        "Content-Type": "application/json",
        Cookie: session.cookie,
        "CF-IPCountry": "US",
        "X-Forwarded-For": "192.0.2.1",
        ...extra,
      },
      body: method === "POST" ? "{}" : undefined,
    });
    if (cf) Object.defineProperty(request, "cf", { value: cf });
    return app.fetch(request, env);
  }
  for (const cf of [{ country: "T1" }, { country: "US", continent: "T1" }]) {
    for (const path of [
      "/api/auth/login/options",
      "/api/auth/login/verify",
      "/api/auth/register/options",
      "/api/auth/recover/verify",
    ])
      assert.equal((await request(path, cf, "POST")).status, 403);
    for (const path of ["/api/auth/me", "/api/reports", "/api/v1/reports"]) {
      const result = await request(path, cf);
      assert.equal(result.status, 403);
      assert.equal((await result.json()).code, "network_blocked");
    }
  }
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM auth_challenges").first()).n,
    0,
  );
  // A header supplied by a client neither overrides edge evidence nor claims Tor by itself.
  assert.equal(
    (
      await request("/api/reports", { country: "US" }, "GET", {
        "CF-IPCountry": "T1",
      })
    ).status,
    200,
  );
  assert.equal((await request("/api/reports", undefined)).status, 503);
  env.NETWORK_POLICY = "misconfigured";
  assert.equal((await request("/api/reports", { country: "US" })).status, 503);
  env.NETWORK_POLICY = "cloudflare-tor";
  assert.equal(
    (await request("/api/auth/logout", { country: "T1" }, "POST")).status,
    200,
  );
  assert.equal((await request("/api/reports", { country: "US" })).status, 401);
});
