// Creates and removes only its own fictional QA account. Never uses a real person's passkey.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { authenticator } from "../../app/tests/webauthn-fixture.js";
const root = fileURLToPath(new URL("../../", import.meta.url));
const origin = "https://theintel.report",
  jar = new Map();
let accountId;
async function request(route, method = "GET", body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  else {
    headers.Origin = origin;
    headers.Cookie = [...jar].map(([k, v]) => k + "=" + v).join("; ");
  }
  const result = await fetch(origin + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(100000),
  });
  if (!token)
    for (const cookie of result.headers.getSetCookie()) {
      const [key, value] = cookie.split(";")[0].split("=");
      if (value) jar.set(key, value);
      else jar.delete(key);
    }
  return {
    status: result.status,
    data: await result.json(),
    headers: result.headers,
  };
}
try {
  assert.equal((await request("/api/reports")).status, 401);
  const key = authenticator(),
    options = await request("/api/auth/register/options", "POST", {
      display_name: "Fictional deployment QA",
    });
  assert.equal(options.status, 200);
  assert.equal(options.data.options.rp.id, "theintel.report");
  const enrolled = await request("/api/auth/register/verify", "POST", {
    response: key.register(options.data.options, {
      origin,
      rp: "theintel.report",
    }),
  });
  assert.equal(
    enrolled.status,
    200,
    enrolled.data.error || "Unexpected status",
  );
  assert.equal(enrolled.data.recovery_codes.length, 8);
  accountId = (await request("/api/auth/me")).data.user.id;
  assert.match(accountId, /^[0-9a-f-]{36}$/);
  const report = await request("/api/reports", "POST", {
    title: "Fictional deployment QA — disposable",
  });
  assert.equal(report.status, 201, report.data.error || "Unexpected status");
  const turn = await request(
    "/api/reports/" + report.data.report.id + "/turn",
    "POST",
    {
      content:
        "This is fictional deployment QA, with no real person or incident. Ask one short documentation question.",
      mode: "interview",
      request_id: crypto.randomUUID(),
    },
  );
  assert.equal(turn.status, 200, turn.data.error || "Unexpected status");
  assert.equal(turn.data.messages.length, 2);
  const challenge = await request("/api/auth/login/options", "POST", {
    reauthenticate: true,
  });
  assert.equal(
    (
      await request("/api/auth/login/verify", "POST", {
        response: key.login(challenge.data.options, {
          origin,
          rp: "theintel.report",
        }),
      })
    ).status,
    200,
  );
  const token = await request("/api/auth/tokens", "POST", {
    label: "Disposable deployment QA",
    scopes: ["reports:read"],
    expires_in_days: 1,
  });
  assert.equal(token.status, 201, token.data.error || "Unexpected status");
  assert.equal(
    (await request("/api/v1/reports", "GET", undefined, token.data.token))
      .status,
    200,
  );
  assert.equal(
    (
      await request(
        "/api/v1/reports",
        "POST",
        { title: "Forbidden" },
        token.data.token,
      )
    ).status,
    403,
  );
  assert.equal(
    (await request("/api/auth/tokens/" + token.data.id, "DELETE", {})).status,
    200,
  );
  assert.equal(
    (await request("/api/v1/reports", "GET", undefined, token.data.token))
      .status,
    401,
  );
  await request("/api/auth/logout", "POST", {});
  assert.equal((await request("/api/reports")).status, 401);
  console.log(
    "Production smoke passed: synthetic WebAuthn, encrypted report round trip, Groq interview, periodic re-authentication, API scopes/revocation, and sign-out.",
  );
} finally {
  if (accountId) {
    const scope = "SELECT id FROM reports WHERE owner_id='" + accountId + "'";
    const sql =
      [
        "report_shares",
        "review_events",
        "revisions",
        "feedback",
        "messages",
        "timeline_versions",
      ]
        .map((table) => `DELETE FROM ${table} WHERE report_id IN (${scope});`)
        .join("\n") +
      `\nDELETE FROM reports WHERE owner_id='${accountId}';\n` +
      [
        "api_tokens",
        "auth_sessions",
        "auth_challenges",
        "recovery_codes",
        "passkeys",
      ]
        .map((table) => `DELETE FROM ${table} WHERE account_id='${accountId}';`)
        .join("\n") +
      `\nDELETE FROM accounts WHERE id='${accountId}';`;
    const cleanup = spawnSync(
      path.join(root, "node_modules/.bin/wrangler"),
      [
        "d1",
        "execute",
        "theintel-report-production",
        "--env",
        "production",
        "--remote",
        "--command",
        sql,
      ],
      { cwd: root, encoding: "utf8" },
    );
    if (cleanup.status !== 0) {
      console.error("QA cleanup failed for account ID:", accountId);
      process.exitCode = 1;
    } else
      console.log("Removed only the synthetic QA account and its records.");
  }
}
