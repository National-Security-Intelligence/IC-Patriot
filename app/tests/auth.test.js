import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  randomBytes,
  createHash,
  sign,
} from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createApp } from "../server/index.js";
import { hash } from "../server/auth.js";
import { database, testEnv } from "./helpers.js";
import { sealText, openText } from "../server/encryption.js";

const b64 = (value) => Buffer.from(value).toString("base64url");
const digest = (value) => createHash("sha256").update(value).digest();
function authenticator() {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    id = randomBytes(32);
  const jwk = pair.publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(
    new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, "base64url")],
      [-3, Buffer.from(jwk.y, "base64url")],
    ]),
  );
  let userHandle,
    counter = 0;
  function data(flags, rp = "localhost") {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(counter);
    return Buffer.concat([digest(rp), Buffer.from([flags]), n]);
  }
  return {
    id: b64(id),
    register(
      options,
      { origin = "http://localhost:8787", rp = "localhost", flags = 0x45 } = {},
    ) {
      userHandle = options.user.id;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const authData = Buffer.concat([
        data(flags, rp),
        Buffer.alloc(16),
        length,
        id,
        Buffer.from(cose),
      ]);
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: { credProps: { rk: true } },
        response: {
          clientDataJSON: b64(
            JSON.stringify({
              type: "webauthn.create",
              challenge: options.challenge,
              origin,
              crossOrigin: false,
            }),
          ),
          attestationObject: b64(
            isoCBOR.encode(
              new Map([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", authData],
              ]),
            ),
          ),
          transports: ["internal"],
        },
      };
    },
    login(
      options,
      {
        origin = "http://localhost:8787",
        rp = "localhost",
        flags = 5,
        badSignature = false,
      } = {},
    ) {
      counter++;
      const client = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: options.challenge,
          origin,
          crossOrigin: false,
        }),
      );
      const authData = data(flags, rp);
      const signature = sign(
        "sha256",
        Buffer.concat([authData, digest(client)]),
        pair.privateKey,
      );
      if (badSignature) signature[signature.length - 1] ^= 1;
      return {
        id: b64(id),
        rawId: b64(id),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64(client),
          authenticatorData: b64(authData),
          signature: b64(signature),
          userHandle,
        },
      };
    },
  };
}
function fixture(t) {
  const db = database();
  t.after(() => db.close());
  const env = testEnv(db),
    calls = [];
  const app = createApp(async (_env, input) => {
    calls.push(input);
    return {
      answer: "Synthetic follow-up",
      draft: input.mode === "draft" ? "Fictional draft" : "",
      citations: [],
    };
  });
  function client() {
    const jar = new Map();
    return {
      jar,
      async request(path, method = "GET", body, headers = {}) {
        const response = await app.fetch(
          new Request(env.APP_ORIGIN + path, {
            method,
            headers: {
              Origin: env.APP_ORIGIN,
              "Content-Type": "application/json",
              Cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
              ...headers,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
          env,
        );
        for (const cookie of response.headers.getSetCookie()) {
          const [k, v] = cookie.split(";")[0].split("=");
          if (v) jar.set(k, v);
          else jar.delete(k);
        }
        const content = await response.text();
        let data;
        try {
          data = JSON.parse(content);
        } catch {
          data = content;
        }
        return { status: response.status, data, headers: response.headers };
      },
    };
  }
  async function register(c = client(), name = "Fictional reporter") {
    const key = authenticator(),
      options = await c.request("/api/auth/register/options", "POST", {
        display_name: name,
      });
    assert.equal(options.status, 200, JSON.stringify(options.data));
    const verified = await c.request("/api/auth/register/verify", "POST", {
      response: key.register(options.data.options),
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.data));
    const me = await c.request("/api/auth/me");
    return {
      client: c,
      key,
      id: me.data.user.id,
      codes: verified.data.recovery_codes,
      verified,
    };
  }
  async function login(c, key, changes) {
    const options = await c.request("/api/auth/login/options", "POST", {});
    return c.request("/api/auth/login/verify", "POST", {
      response: key.login(options.data.options, changes),
    });
  }
  return { db, env, app, calls, client, register, login };
}

test("real WebAuthn registration/login, session cookies, replay protection, and logout", async (t) => {
  const f = fixture(t),
    c = f.client();
  assert.equal((await c.request("/api/reports")).status, 401);
  const a = await f.register(c);
  assert.equal(a.codes.length, 8);
  assert.match(
    a.verified.headers.get("Set-Cookie"),
    /HttpOnly; SameSite=Strict/,
  );
  const stored = await f.db.prepare("SELECT * FROM recovery_codes").all();
  assert.equal(stored.results.length, 8);
  assert.equal(
    stored.results.some((r) => a.codes.includes(r.code_hash)),
    false,
  );
  const token = c.jar.get("intel_session");
  assert.ok(
    await f.db
      .prepare("SELECT token_hash FROM auth_sessions WHERE token_hash=?")
      .bind(await hash(token))
      .first(),
  );
  assert.equal((await c.request("/api/auth/logout", "POST", {})).status, 200);
  assert.equal((await c.request("/api/auth/me")).status, 401);
  const options = await c.request("/api/auth/login/options", "POST", {});
  const response = a.key.login(options.data.options);
  const flow = c.jar.get("intel_flow");
  assert.equal(
    (await c.request("/api/auth/login/verify", "POST", { response })).status,
    200,
  );
  c.jar.set("intel_flow", flow);
  assert.equal(
    (await c.request("/api/auth/login/verify", "POST", { response })).status,
    400,
  );
  assert.equal((await c.request("/api/auth/me")).data.user.id, a.id);
  await f.db
    .prepare("UPDATE auth_sessions SET last_seen=?")
    .bind(Date.now() - 31 * 60000)
    .run();
  assert.equal((await c.request("/api/auth/me")).status, 401);
});

test("WebAuthn rejects forged signatures, wrong origins/RPs, missing UV, and mismatched challenges", async (t) => {
  const f = fixture(t),
    a = await f.register();
  for (const change of [
    { badSignature: true },
    { origin: "https://evil.example" },
    { rp: "evil.example" },
    { flags: 1 },
  ]) {
    const c = f.client();
    assert.equal((await f.login(c, a.key, change)).status, 400);
    assert.equal((await c.request("/api/auth/me")).status, 401);
  }
  const c = f.client(),
    first = await c.request("/api/auth/login/options", "POST", {});
  await c.request("/api/auth/login/options", "POST", {});
  assert.equal(
    (
      await c.request("/api/auth/login/verify", "POST", {
        response: a.key.login(first.data.options),
      })
    ).status,
    400,
  );
  for (const changes of [
    { origin: "https://evil.example" },
    { rp: "evil.example" },
    { flags: 0x41 },
  ]) {
    const options = await c.request("/api/auth/register/options", "POST", {});
    assert.equal(
      (
        await c.request("/api/auth/register/verify", "POST", {
          response: authenticator().register(options.data.options, changes),
        })
      ).status,
      400,
    );
  }
  assert.equal(
    (
      await c.request(
        "/api/auth/register/options",
        "POST",
        {},
        { Origin: "https://evil.example" },
      )
    ).status,
    403,
  );
  assert.equal(
    (await c.request("/api/auth/register/options", "POST", {}, { Origin: "" }))
      .status,
    403,
  );
});

test("recovery requires a verified new passkey, rotates codes, and revokes old keys and sessions", async (t) => {
  const f = fixture(t),
    a = await f.register(),
    b = f.client(),
    recovering = f.client();
  assert.equal((await f.login(b, a.key)).status, 200);
  const report = await a.client.request("/api/reports", "POST", {
    title: "Recovery fixture",
  });
  const options = await recovering.request(
    "/api/auth/recover/options",
    "POST",
    { recovery_code: a.codes[0] },
  );
  assert.equal(options.status, 200);
  assert.equal((await recovering.request("/api/reports")).status, 401);
  const newKey = authenticator();
  const result = await recovering.request("/api/auth/recover/verify", "POST", {
    response: newKey.register(options.data.options),
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.recovery_codes.length, 8);
  assert.equal((await recovering.request("/api/auth/me")).data.user.id, a.id);
  assert.equal(
    (await recovering.request("/api/reports/" + report.data.report.id)).status,
    200,
  );
  assert.equal((await a.client.request("/api/auth/me")).status, 401);
  assert.equal((await b.request("/api/auth/me")).status, 401);
  assert.equal((await f.login(f.client(), a.key)).status, 400);
  assert.equal((await f.login(f.client(), newKey)).status, 200);
  for (const code of a.codes.slice(0, 2))
    assert.equal(
      (
        await f
          .client()
          .request("/api/auth/recover/options", "POST", { recovery_code: code })
      ).status,
      400,
    );
  assert.equal(
    (
      await f.db
        .prepare("SELECT COUNT(*) AS n FROM passkeys WHERE account_id=?")
        .bind(a.id)
        .first()
    ).n,
    1,
  );
});

test("failed recovery preserves the code; concurrent recovery flows cannot both succeed", async (t) => {
  const f = fixture(t),
    a = await f.register(),
    first = f.client(),
    second = f.client();
  const bad = await first.request("/api/auth/recover/options", "POST", {
    recovery_code: a.codes[0],
  });
  assert.equal(
    (
      await first.request("/api/auth/recover/verify", "POST", {
        response: authenticator().register(bad.data.options, { flags: 0x41 }),
      })
    ).status,
    400,
  );
  assert.equal((await a.client.request("/api/auth/me")).status, 200);
  const o1 = await first.request("/api/auth/recover/options", "POST", {
    recovery_code: a.codes[0],
  });
  const o2 = await second.request("/api/auth/recover/options", "POST", {
    recovery_code: a.codes[1],
  });
  assert.equal(
    (
      await first.request("/api/auth/recover/verify", "POST", {
        response: authenticator().register(o1.data.options),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await second.request("/api/auth/recover/verify", "POST", {
        response: authenticator().register(o2.data.options),
      })
    ).status,
    400,
  );
});

test("passkey management requires fresh verification and prevents removing the last passkey", async (t) => {
  const f = fixture(t),
    a = await f.register();
  assert.equal(
    (await a.client.request("/api/auth/passkeys/" + a.key.id, "DELETE", {}))
      .status,
    409,
  );
  const o = await a.client.request("/api/auth/passkeys/options", "POST", {
      label: "Backup",
    }),
    key = authenticator();
  assert.equal(
    (
      await a.client.request("/api/auth/passkeys/verify", "POST", {
        response: key.register(o.data.options),
      })
    ).status,
    200,
  );
  const other = f.client();
  assert.equal((await f.login(other, key)).status, 200);
  assert.equal(
    (await a.client.request("/api/auth/passkeys/" + key.id, "DELETE", {}))
      .status,
    200,
  );
  assert.equal((await other.request("/api/auth/me")).status, 401);
  await f.db
    .prepare("UPDATE auth_sessions SET authenticated_at=?")
    .bind(Date.now() - 6 * 60000)
    .run();
  assert.equal(
    (await a.client.request("/api/auth/passkeys/options", "POST", {})).status,
    403,
  );
  assert.equal(
    (await a.client.request("/api/auth/recovery-codes", "POST", {})).status,
    403,
  );
  const renewed = await a.client.request("/api/auth/login/options", "POST", {
    reauthenticate: true,
  });
  assert.equal(
    (
      await a.client.request("/api/auth/login/verify", "POST", {
        response: a.key.login(renewed.data.options),
      })
    ).status,
    200,
  );
  assert.equal(
    (await a.client.request("/api/auth/recovery-codes", "POST", {})).status,
    200,
  );
});

test("accounts cannot list, read, mutate, export, or retrieve feedback from another account", async (t) => {
  const f = fixture(t),
    a = await f.register(),
    b = await f.register();
  const r = (
    await a.client.request("/api/reports", "POST", {
      title: "ACCOUNT_A_PRIVATE",
    })
  ).data.report.id;
  const fb = await a.client.request(`/api/reports/${r}/feedback`, "POST", {
    scope: "shared",
    content: "PRIVATE_FEEDBACK_SENTINEL",
    reason: "Fictional QA",
  });
  assert.equal(fb.status, 201, JSON.stringify(fb.data));
  const item = fb.data.feedback[0];
  assert.equal(
    (
      await a.client.request("/api/feedback/" + item.id, "PATCH", {
        decision: "approved",
        revision: item.revision,
        note: "Fixture",
        confirm_shared: true,
      })
    ).status,
    200,
  );
  for (const [suffix, method, payload] of [
    ["", "GET"],
    ["/export", "GET"],
    ["/timeline", "GET"],
    ["/timeline", "POST", {}],
    ["/turn", "POST", {}],
    ["/draft", "PUT", {}],
    ["/review", "POST", {}],
    ["/feedback", "POST", {}],
    ["/share-preview", "GET"],
    ["/shares", "POST", {}],
  ]) {
    assert.equal(
      (await b.client.request("/api/reports/" + r + suffix, method, payload))
        .status,
      404,
      suffix,
    );
  }
  assert.equal(
    (
      await b.client.request("/api/feedback/" + item.id, "PATCH", {
        decision: "revoked",
        revision: 2,
      })
    ).status,
    404,
  );
  assert.equal(
    JSON.stringify((await b.client.request("/api/reports")).data).includes(
      "ACCOUNT_A_PRIVATE",
    ),
    false,
  );
  const rb = (await b.client.request("/api/reports", "POST", { title: "B" }))
    .data.report.id;
  assert.equal(
    (
      await b.client.request(`/api/reports/${rb}/turn`, "POST", {
        content: "PRIVATE_FEEDBACK_SENTINEL",
        mode: "interview",
        request_id: crypto.randomUUID(),
      })
    ).status,
    200,
  );
  assert.equal(
    JSON.stringify(f.calls.at(-1).context).includes(
      "PRIVATE_FEEDBACK_SENTINEL",
    ),
    false,
  );
  const raw = await f.db
    .prepare("SELECT * FROM feedback WHERE id=?")
    .bind(item.id)
    .first();
  assert.equal(raw.content.includes("PRIVATE_FEEDBACK_SENTINEL"), false);
  assert.match(raw.content, /^irenc1:/);
  assert.equal(
    await f.db
      .prepare("SELECT name FROM sqlite_master WHERE name='feedback_fts'")
      .first(),
    null,
  );
});

test("sharing discloses only the confirmed snapshot and revocation removes recipient access", async (t) => {
  const f = fixture(t),
    a = await f.register(),
    b = await f.register(),
    c = await f.register();
  const r = (
    await a.client.request("/api/reports", "POST", { title: "Shared fixture" })
  ).data.report.id;
  await a.client.request(`/api/reports/${r}/turn`, "POST", {
    content: "PRIVATE_INTERVIEW_ONLY",
    mode: "interview",
    request_id: crypto.randomUUID(),
  });
  const preview = (await a.client.request(`/api/reports/${r}/share-preview`))
    .data.snapshot;
  assert.equal(
    JSON.stringify(preview).includes("PRIVATE_INTERVIEW_ONLY"),
    false,
  );
  assert.equal(
    (
      await a.client.request(`/api/reports/${r}/shares`, "POST", {
        recipient_id: b.id,
        snapshot: preview,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.client.request(`/api/reports/${r}/shares`, "POST", {
        recipient_id: b.id,
        confirm_share: true,
        snapshot: { ...preview, title: "Changed" },
      })
    ).status,
    409,
  );
  const shared = await a.client.request(`/api/reports/${r}/shares`, "POST", {
    recipient_id: b.id,
    confirm_share: true,
    snapshot: preview,
  });
  assert.equal(shared.status, 201);
  const path = "/api/shares/" + shared.data.id;
  assert.deepEqual((await b.client.request(path)).data.snapshot, preview);
  assert.equal((await b.client.request("/api/reports/" + r)).status, 404);
  assert.equal((await c.client.request(path)).status, 404);
  assert.equal((await b.client.request(path, "DELETE", {})).status, 404);
  const raw = await f.db
    .prepare("SELECT snapshot FROM report_shares WHERE id=?")
    .bind(shared.data.id)
    .first();
  assert.match(raw.snapshot, /^irenc1:/);
  assert.equal(raw.snapshot.includes("Shared fixture"), false);
  assert.equal((await a.client.request(path, "DELETE", {})).status, 200);
  assert.equal((await b.client.request(path)).status, 404);
  assert.equal((await b.client.request("/api/shares")).data.shares.length, 0);
});

test("ML-KEM envelopes randomize ciphertext, bind record identity, reject tampering, and support key rotation", async () => {
  const env = testEnv(null),
    context = "report-A:title";
  const first = await sealText(env, context, "PRIVATE TEXT"),
    second = await sealText(env, context, "PRIVATE TEXT");
  assert.notEqual(first, second);
  assert.equal(first.includes("PRIVATE TEXT"), false);
  assert.equal(await openText(env, context, first), "PRIVATE TEXT");
  await assert.rejects(openText(env, "report-B:title", first));
  const envelope = JSON.parse(first.slice(7));
  const tampered = Buffer.from(envelope.body, "base64url");
  tampered[0] ^= 1;
  envelope.body = b64(tampered);
  await assert.rejects(
    openText(env, context, "irenc1:" + JSON.stringify(envelope)),
  );
  await assert.rejects(openText(env, context, "legacy plaintext"));
  await assert.rejects(sealText({}, context, "never store plaintext"));
  const ring = JSON.parse(env.REPORT_KEM_KEYS);
  ring.keys.next = b64(randomBytes(64));
  ring.active = "next";
  const rotated = { ...env, REPORT_KEM_KEYS: JSON.stringify(ring) };
  assert.equal(await openText(rotated, context, first), "PRIVATE TEXT");
  const next = await sealText(rotated, context, "NEXT");
  assert.equal(JSON.parse(next.slice(7)).kid, "next");
  delete ring.keys.test;
  await assert.rejects(
    openText({ ...env, REPORT_KEM_KEYS: JSON.stringify(ring) }, context, first),
  );
});

test("new report content is ciphertext in every persistence path; legacy records are not claimed", async (t) => {
  const f = fixture(t);
  const orphan = crypto.randomUUID();
  await f.db
    .prepare(
      "INSERT INTO reports(id,title,created_at,updated_at) VALUES (?,?,?,?)",
    )
    .bind(orphan, "Legacy fixture", "2021-04-01", "2021-04-01")
    .run();
  const a = await f.register();
  assert.equal((await a.client.request("/api/reports/" + orphan)).status, 404);
  assert.equal(
    (
      await f.db
        .prepare("SELECT owner_id FROM reports WHERE id=?")
        .bind(orphan)
        .first()
    ).owner_id,
    null,
  );
  const marker = "PRIVATE_PERSISTENCE_SENTINEL";
  const report = (
    await a.client.request("/api/reports", "POST", { title: marker })
  ).data.report.id;
  assert.equal(
    (
      await a.client.request(`/api/reports/${report}/turn`, "POST", {
        content: marker,
        mode: "draft",
        request_id: crypto.randomUUID(),
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await a.client.request(`/api/reports/${report}/timeline`, "POST", {
        event_id: crypto.randomUUID(),
        date_precision: "unknown",
        event_date: "",
        approximate: false,
        account: marker,
        records: marker,
        interpretation: marker,
      })
    ).status,
    201,
  );
  const feedback = await a.client.request(
    `/api/reports/${report}/feedback`,
    "POST",
    { scope: "report", content: marker, reason: marker },
  );
  const item = feedback.data.feedback[0];
  assert.equal(
    (
      await a.client.request("/api/feedback/" + item.id, "PATCH", {
        decision: "approved",
        revision: item.revision,
        note: marker,
      })
    ).status,
    200,
  );
  const exported = await a.client.request(`/api/reports/${report}/export`);
  assert.equal(exported.status, 200);
  assert.ok(JSON.stringify(exported.data).includes(marker));
  for (const table of [
    "reports",
    "messages",
    "revisions",
    "feedback",
    "review_events",
    "timeline_versions",
  ]) {
    const rows = await f.db.prepare("SELECT * FROM " + table).all();
    assert.ok(rows.results.length > 0, table);
    assert.equal(
      JSON.stringify(rows.results).includes(marker),
      false,
      table + " leaked plaintext",
    );
  }
  const raw = await f.db
    .prepare("SELECT title FROM reports WHERE id=?")
    .bind(report)
    .first();
  const other = (
    await a.client.request("/api/reports", "POST", { title: "Other" })
  ).data.report.id;
  await f.db
    .prepare("UPDATE reports SET title=? WHERE id=?")
    .bind(raw.title, other)
    .run();
  assert.equal((await a.client.request("/api/reports/" + other)).status, 503);
});

test("expired challenges, rate limits, and HTTPS session cookie policy fail closed", async (t) => {
  const f = fixture(t),
    c = f.client();
  const o = await c.request("/api/auth/register/options", "POST", {});
  await f.db
    .prepare("UPDATE auth_challenges SET expires_at=?")
    .bind(Date.now() - 1)
    .run();
  assert.equal(
    (
      await c.request("/api/auth/register/verify", "POST", {
        response: authenticator().register(o.data.options),
      })
    ).status,
    400,
  );
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await c.request("/api/auth/recover/options", "POST", {
          recovery_code: "invalid",
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await c.request("/api/auth/recover/options", "POST", {
        recovery_code: "invalid",
      })
    ).status,
    429,
  );
  const env = {
    ...f.env,
    APP_ORIGIN: "https://theintel.report",
    DEPLOYMENT_MODE: "production",
  };
  const result = await f.app.fetch(
    new Request(env.APP_ORIGIN + "/api/auth/register/options", {
      method: "POST",
      headers: {
        Origin: env.APP_ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "192.0.2.1",
      },
      body: "{}",
    }),
    env,
  );
  assert.equal(result.status, 200);
  assert.match(
    result.headers.get("Set-Cookie"),
    /^__Host-intel_flow=.*; Path=\/; HttpOnly; SameSite=Strict; Max-Age=300; Secure$/,
  );
});
