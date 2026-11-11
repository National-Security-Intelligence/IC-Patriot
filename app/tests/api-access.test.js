import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.js";
import { database, testEnv, seedSession } from "./helpers.js";
import { hash } from "../server/auth.js";
function fixture(t) {
  const db = database();
  t.after(() => db.close());
  const env = testEnv(db);
  const app = createApp(async () => ({
    answer: "Fictional answer",
    draft: "",
    citations: [],
  }));
  async function request(path, method = "GET", body, headers = {}) {
    const result = await app.fetch(
      new Request(env.APP_ORIGIN + path, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
    return {
      status: result.status,
      data: await result.json(),
      headers: result.headers,
    };
  }
  async function owner() {
    const s = await seedSession(db);
    return {
      ...s,
      request: (path, method, body) =>
        request(path, method, body, {
          Origin: env.APP_ORIGIN,
          Cookie: s.cookie,
        }),
    };
  }
  async function issue(o, scopes = ["reports:read"]) {
    const result = await o.request("/api/auth/tokens", "POST", {
      label: "Fictional integration",
      scopes,
      expires_in_days: 1,
    });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  }
  return { db, env, app, request, owner, issue };
}
test("API token is shown once, stored hashed, scoped to its owner, and immediately revocable", async (t) => {
  const f = fixture(t),
    a = await f.owner(),
    b = await f.owner(),
    token = await f.issue(a, ["reports:read", "reports:write"]);
  const headers = { Authorization: "Bearer " + token.token };
  const stored = await f.db
    .prepare("SELECT * FROM api_tokens WHERE id=?")
    .bind(token.id)
    .first();
  assert.equal(stored.token_hash, await hash(token.token));
  assert.equal(JSON.stringify(stored).includes(token.token), false);
  assert.equal(
    JSON.stringify((await a.request("/api/auth/tokens")).data).includes(
      token.token,
    ),
    false,
  );
  const created = await f.request(
    "/api/v1/reports",
    "POST",
    { title: "Fictional API report" },
    headers,
  );
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.report.id;
  assert.equal((await b.request("/api/reports/" + id)).status, 404);
  const other = (
    await b.request("/api/reports", "POST", { title: "Other account" })
  ).data.report.id;
  assert.equal(
    (await f.request("/api/v1/reports/" + other, "GET", undefined, headers))
      .status,
    404,
  );
  assert.equal(
    (await f.request("/api/v1/reports/" + id, "GET", undefined, headers))
      .status,
    200,
  );
  assert.equal(
    (await b.request("/api/auth/tokens/" + token.id, "DELETE", {})).status,
    404,
  );
  assert.equal(
    (await a.request("/api/auth/tokens/" + token.id, "DELETE", {})).status,
    200,
  );
  assert.equal(
    (await f.request("/api/v1/reports", "GET", undefined, headers)).status,
    401,
  );
});
test("API scopes, interactive-only operations, origin checks, and cookie ambiguity cannot be bypassed", async (t) => {
  const f = fixture(t),
    a = await f.owner(),
    token = await f.issue(a);
  const headers = { Authorization: "Bearer " + token.token };
  assert.equal(
    (await f.request("/api/v1/reports", "GET", undefined, headers)).status,
    200,
  );
  assert.equal(
    (
      await f.request(
        "/api/v1/reports",
        "POST",
        { title: "No write access" },
        headers,
      )
    ).status,
    403,
  );
  for (const path of [
    "/api/v1/auth/tokens",
    "/api/v1/shares",
    "/api/v1/reports/fake/review",
    "/api/v1/feedback/fake",
  ])
    assert.equal((await f.request(path, "POST", {}, headers)).status, 403);
  assert.equal(
    (
      await f.request("/api/v1/reports", "GET", undefined, {
        ...headers,
        Cookie: a.cookie,
      })
    ).status,
    401,
  );
  assert.equal(
    (await f.request("/api/reports", "GET", undefined, headers)).status,
    400,
  );
  assert.equal(
    (
      await f.request("/api/v1/reports", "GET", undefined, {
        ...headers,
        Origin: "https://evil.example",
      })
    ).status,
    403,
  );
  const invalid = await f.request("/api/v1/reports");
  assert.equal(invalid.status, 401);
  assert.equal(invalid.data.code, "unauthenticated");
  assert.ok(invalid.data.request_id);
  assert.equal(invalid.headers.get("Access-Control-Allow-Origin"), null);
});
test("expiration and account recovery epoch invalidate API tokens while browser sign-out is separate", async (t) => {
  const f = fixture(t),
    a = await f.owner(),
    one = await f.issue(a),
    two = await f.issue(a);
  await f.db
    .prepare("UPDATE api_tokens SET expires_at=? WHERE id=?")
    .bind(Date.now() - 1, one.id)
    .run();
  assert.equal(
    (
      await f.request("/api/v1/reports", "GET", undefined, {
        Authorization: "Bearer " + one.token,
      })
    ).status,
    401,
  );
  await a.request("/api/auth/logout", "POST", {});
  assert.equal(
    (
      await f.request("/api/v1/reports", "GET", undefined, {
        Authorization: "Bearer " + two.token,
      })
    ).status,
    200,
  );
  await f.db
    .prepare("UPDATE accounts SET auth_epoch=auth_epoch+1 WHERE id=?")
    .bind(a.id)
    .run();
  assert.equal(
    (
      await f.request("/api/v1/reports", "GET", undefined, {
        Authorization: "Bearer " + two.token,
      })
    ).status,
    401,
  );
});
test("API issuance requires verified freshness, validates scope and expiry, and account throttling returns retry metadata", async (t) => {
  const f = fixture(t),
    a = await f.owner();
  for (const body of [
    { label: "x", scopes: ["admin"], expires_in_days: 1 },
    { label: "x", scopes: ["reports:read"], expires_in_days: 91 },
  ])
    assert.equal(
      (await a.request("/api/auth/tokens", "POST", body)).status,
      400,
    );
  const token = await f.issue(a),
    window = Math.floor(Date.now() / 60000);
  await f.db
    .prepare("INSERT INTO auth_rate_limits VALUES (?,?,?)")
    .bind(await hash(`account:${a.id}:api:${window}`), 120, Date.now() + 300000)
    .run();
  const result = await f.request("/api/v1/reports", "GET", undefined, {
    Authorization: "Bearer " + token.token,
  });
  assert.equal(result.status, 429);
  assert.equal(result.headers.get("Retry-After"), "60");
  await f.db
    .prepare(
      "UPDATE auth_sessions SET verification_due_at=? WHERE account_id=?",
    )
    .bind(Date.now() - 1, a.id)
    .run();
  assert.equal(
    (
      await a.request("/api/auth/tokens", "POST", {
        label: "x",
        scopes: ["reports:read"],
        expires_in_days: 1,
      })
    ).status,
    401,
  );
});
