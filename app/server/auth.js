import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { AppError } from "./model.js";

export const time = () => Date.now();
export const base64 = (bytes) => {
  let raw = "";
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const bytes = (value) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
export const randomToken = () =>
  base64(crypto.getRandomValues(new Uint8Array(32)));
export const hash = async (value) =>
  base64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
const MINUTE = 60000,
  SESSION_MAX = 12 * 60 * MINUTE,
  IDLE_MAX = 30 * MINUTE;

export function authConfig(env) {
  let origin;
  try {
    origin = new URL(env.APP_ORIGIN);
  } catch {
    throw new AppError(503, "Authentication origin is not configured.");
  }
  const local = origin.hostname === "localhost" && origin.protocol === "http:";
  if (
    origin.origin !== env.APP_ORIGIN ||
    (!local &&
      (origin.protocol !== "https:" || origin.hostname !== "theintel.report"))
  )
    throw new AppError(
      503,
      "Configure the exact HTTPS origin for theintel.report, or localhost for development.",
    );
  return {
    origin: origin.origin,
    rpID: origin.hostname,
    secure: !local,
    sessionName: local ? "intel_session" : "__Host-intel_session",
    flowName: local ? "intel_flow" : "__Host-intel_flow",
  };
}
export function readCookie(request, name) {
  const parts = (request.headers.get("Cookie") || "")
    .split(";")
    .map((part) => part.trim());
  const matches = parts.filter((part) => part.startsWith(name + "="));
  if (matches.length !== 1) return "";
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : "";
}
function cookie(config, name, value, seconds) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${config.secure ? "; Secure" : ""}`;
}
function response(data, config, sessionToken, flowToken) {
  const headers = new Headers();
  if (sessionToken !== undefined)
    headers.append(
      "Set-Cookie",
      cookie(
        config,
        config.sessionName,
        sessionToken,
        sessionToken ? SESSION_MAX / 1000 : 0,
      ),
    );
  if (flowToken !== undefined)
    headers.append(
      "Set-Cookie",
      cookie(config, config.flowName, flowToken, flowToken ? 300 : 0),
    );
  return Response.json(data, { headers });
}
export async function readBody(request) {
  const raw = await request.text();
  if (raw.length > 100000) throw new AppError(413, "Request is too large.");
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) throw 0;
    return input;
  } catch {
    throw new AppError(400, "Invalid JSON request.");
  }
}
function label(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !value.trim() || value.length > 80)
    throw new AppError(400, "Use a name of 1–80 characters.");
  return value.trim();
}
export async function getSession(request, env, required = true) {
  const config = authConfig(env),
    token = readCookie(request, config.sessionName);
  const tokenHash = token ? await hash(token) : "";
  const session = tokenHash
    ? await env.DB.prepare(
        `SELECT s.*, a.display_name FROM auth_sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>? AND s.last_seen>? AND s.auth_epoch=a.auth_epoch AND s.verification_due_at>?`,
      )
        .bind(tokenHash, time(), time() - IDLE_MAX, time())
        .first()
    : null;
  if (!session) {
    if (required) throw new AppError(401, "Sign in to access your reports.");
    return null;
  }
  await env.DB.prepare(
    "UPDATE auth_sessions SET last_seen=? WHERE token_hash=?",
  )
    .bind(time(), tokenHash)
    .run();
  return session;
}
export function requireFresh(session) {
  if (time() - session.authenticated_at > 5 * MINUTE)
    throw new AppError(
      403,
      "Confirm your passkey again in Account security before this action.",
    );
}
export function requirePresence(session) {
  if (!session.api_token_id && time() >= session.verification_due_at)
    throw new AppError(401, "Verification expired. Sign in again.");
}
export async function atomic(db, condition, args, statements) {
  const guard = crypto.randomUUID();
  try {
    return await db.batch([
      db
        .prepare(
          `INSERT INTO auth_guards(id,valid) VALUES (?,CASE WHEN (${condition}) THEN 1 ELSE 0 END)`,
        )
        .bind(guard, ...args),
      ...statements,
      db.prepare("DELETE FROM auth_guards WHERE id=?").bind(guard),
    ]);
  } catch (error) {
    if (
      /CHECK constraint failed|UNIQUE constraint failed/.test(
        error.message || "",
      )
    )
      throw new AppError(
        409,
        "The account changed during this operation. Start again.",
      );
    throw error;
  }
}
async function throttle(request, env, action) {
  const timestamp = time(),
    window = Math.floor(timestamp / (5 * MINUTE));
  const address =
    env.DEPLOYMENT_MODE === "production"
      ? request.headers.get("CF-Connecting-IP")
      : "local";
  if (!address)
    throw new AppError(503, "Trusted client address is unavailable.");
  const bucket = await hash(`${address}:${action}:${window}`);
  const row = await env.DB.prepare(
    `INSERT INTO auth_rate_limits(bucket,count,expires_at) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count`,
  )
    .bind(bucket, timestamp + 10 * MINUTE)
    .first();
  if (row.count > (action === "recover" ? 5 : 30))
    throw new AppError(
      429,
      "Too many attempts. Wait five minutes before trying again.",
    );
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE expires_at<?")
    .bind(timestamp)
    .run();
  await env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at<?")
    .bind(timestamp)
    .run();
}
async function saveFlow(db, config, options, details) {
  const token = randomToken();
  await db
    .prepare("INSERT INTO auth_challenges VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(
      await hash(token),
      details.purpose,
      options.challenge,
      details.account_id || "",
      details.display_name || "",
      details.label || "Passkey",
      details.epoch ?? 0,
      details.session_hash || "",
      details.recovery_hash || "",
      time() + 5 * MINUTE,
    )
    .run();
  return response({ options }, config, undefined, token);
}
async function takeFlow(request, env, purpose) {
  const token = readCookie(request, authConfig(env).flowName);
  const flow = token
    ? await env.DB.prepare(
        "DELETE FROM auth_challenges WHERE token_hash=? AND purpose=? AND expires_at>? RETURNING *",
      )
        .bind(await hash(token), purpose, time())
        .first()
    : null;
  if (!flow)
    throw new AppError(
      400,
      "This sign-in request expired or was already used. Start again.",
    );
  return flow;
}
async function registrationOptions(config, account, keys = []) {
  return generateRegistrationOptions({
    rpName: "theintel.report",
    rpID: config.rpID,
    userID: new TextEncoder().encode(account.id),
    userName: `${account.display_name} (${account.id.slice(0, 8)})`,
    userDisplayName: account.display_name,
    attestationType: "none",
    supportedAlgorithmIDs: [-7, -257],
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    excludeCredentials: keys.map((key) => ({
      id: key.id,
      transports: JSON.parse(key.transports),
    })),
  });
}
async function newCodes(db, accountId) {
  const codes = Array.from({ length: 8 }, () => `ir-${randomToken()}`);
  const statements = [];
  for (const code of codes)
    statements.push(
      db
        .prepare("INSERT INTO recovery_codes VALUES (?,?)")
        .bind(await hash(code), accountId),
    );
  return { codes, statements };
}
async function newSession(db, accountId, credentialId, epoch) {
  const token = randomToken(),
    timestamp = time();
  return {
    token,
    statement: db
      .prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,?)")
      .bind(
        await hash(token),
        accountId,
        credentialId,
        epoch,
        timestamp,
        timestamp + SESSION_MAX,
        timestamp,
        timestamp +
          75000 +
          (crypto.getRandomValues(new Uint32Array(1))[0] % 30001),
      ),
  };
}
function keyStatement(db, flow, credential) {
  return db
    .prepare("INSERT INTO passkeys VALUES (?,?,?,?,?,?,?)")
    .bind(
      credential.id,
      flow.account_id,
      base64(credential.publicKey),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      flow.label,
      time(),
    );
}
const sessionCondition = `EXISTS(SELECT 1 FROM auth_sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.account_id=? AND s.auth_epoch=a.auth_epoch AND a.auth_epoch=? AND s.expires_at>? AND s.authenticated_at>? AND s.verification_due_at>?)`;
const sessionArgs = (session) => [
  session.token_hash,
  session.account_id,
  session.auth_epoch,
  time(),
  time() - 5 * MINUTE,
  time(),
];

export async function authRoute(request, env, path) {
  const config = authConfig(env),
    db = env.DB,
    method = request.method;
  if (path === "/api/auth/me" && method === "GET") {
    const s = await getSession(request, env);
    return response(
      {
        user: { id: s.account_id, display_name: s.display_name },
        fresh: time() - s.authenticated_at <= 5 * MINUTE,
        verification_due_at: s.verification_due_at,
        server_time: time(),
      },
      config,
    );
  }
  if (path === "/api/auth/logout" && method === "POST") {
    const token = readCookie(request, config.sessionName);
    if (token)
      await db
        .prepare("DELETE FROM auth_sessions WHERE token_hash=?")
        .bind(await hash(token))
        .run();
    return response({ ok: true }, config, "", "");
  }
  if (path === "/api/auth/security" && method === "GET") {
    const s = await getSession(request, env);
    const keys = await db
      .prepare(
        "SELECT id,label,created_at FROM passkeys WHERE account_id=? ORDER BY created_at",
      )
      .bind(s.account_id)
      .all();
    const remaining = await db
      .prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE account_id=?")
      .bind(s.account_id)
      .first();
    return response(
      { passkeys: keys.results, recovery_codes_remaining: remaining.n },
      config,
    );
  }
  if (method === "POST" && path.endsWith("/options")) {
    const input = await readBody(request),
      purpose = path.split("/")[3];
    if (!["register", "login", "recover", "passkeys"].includes(purpose))
      throw new AppError(404, "Endpoint not found.");
    await throttle(request, env, purpose);
    if (purpose === "login") {
      const current =
        input.reauthenticate === true ? await getSession(request, env) : null;
      const options = await generateAuthenticationOptions({
        rpID: config.rpID,
        userVerification: "required",
      });
      return saveFlow(db, config, options, {
        purpose,
        account_id: current?.account_id,
        session_hash: current?.token_hash,
      });
    }
    let account,
      session,
      recoveryHash = "";
    if (purpose === "register")
      account = {
        id: crypto.randomUUID(),
        display_name: label(input.display_name, "Reporter"),
        auth_epoch: 0,
      };
    if (purpose === "passkeys") {
      session = await getSession(request, env);
      requireFresh(session);
      account = {
        id: session.account_id,
        display_name: session.display_name,
        auth_epoch: session.auth_epoch,
      };
    }
    if (purpose === "recover") {
      if (
        typeof input.recovery_code !== "string" ||
        !/^ir-[A-Za-z0-9_-]{43}$/.test(input.recovery_code.trim())
      )
        throw new AppError(
          400,
          "Recovery code is invalid or no longer available.",
        );
      recoveryHash = await hash(input.recovery_code.trim());
      account = await db
        .prepare(
          "SELECT a.* FROM accounts a JOIN recovery_codes r ON r.account_id=a.id WHERE r.code_hash=?",
        )
        .bind(recoveryHash)
        .first();
      if (!account)
        throw new AppError(
          400,
          "Recovery code is invalid or no longer available.",
        );
    }
    const keys =
      purpose === "passkeys"
        ? (
            await db
              .prepare("SELECT * FROM passkeys WHERE account_id=?")
              .bind(account.id)
              .all()
          ).results
        : [];
    const options = await registrationOptions(config, account, keys);
    return saveFlow(db, config, options, {
      purpose,
      account_id: account.id,
      display_name: account.display_name,
      epoch: account.auth_epoch,
      label: label(input.label, "Passkey"),
      session_hash: session?.token_hash,
      recovery_hash: recoveryHash,
    });
  }
  if (method === "POST" && path.endsWith("/verify")) {
    const purpose = path.split("/")[3];
    if (!["register", "login", "recover", "passkeys"].includes(purpose))
      throw new AppError(404, "Endpoint not found.");
    const input = await readBody(request),
      flow = await takeFlow(request, env, purpose);
    if (purpose === "login") {
      try {
        if (flow.session_hash) {
          const current = await getSession(request, env);
          if (current.token_hash !== flow.session_hash)
            throw new AppError(
              401,
              "Verification session changed. Sign in again.",
            );
        }
        const credential = await db
          .prepare(
            "SELECT p.*,a.auth_epoch FROM passkeys p JOIN accounts a ON a.id=p.account_id WHERE p.id=?",
          )
          .bind(typeof input.response?.id === "string" ? input.response.id : "")
          .first();
        if (
          !credential ||
          (flow.account_id && flow.account_id !== credential.account_id)
        )
          throw new AppError(400, "Passkey verification failed.");
        if (
          input.response.response?.userHandle !==
          base64(new TextEncoder().encode(credential.account_id))
        )
          throw new AppError(400, "Passkey account does not match.");
        let checked;
        try {
          checked = await verifyAuthenticationResponse({
            response: input.response,
            expectedChallenge: flow.challenge,
            expectedOrigin: config.origin,
            expectedRPID: config.rpID,
            requireUserVerification: true,
            credential: {
              id: credential.id,
              publicKey: bytes(credential.public_key),
              counter: credential.counter,
              transports: JSON.parse(credential.transports),
            },
          });
        } catch {
          throw new AppError(400, "Passkey verification failed.");
        }
        if (!checked.verified)
          throw new AppError(400, "Passkey verification failed.");
        const session = await newSession(
          db,
          credential.account_id,
          credential.id,
          credential.auth_epoch,
        );
        const oldToken = readCookie(request, config.sessionName);
        await atomic(
          db,
          "EXISTS(SELECT 1 FROM passkeys p JOIN accounts a ON a.id=p.account_id WHERE p.id=? AND p.counter=? AND a.auth_epoch=?)" +
            (flow.session_hash
              ? " AND EXISTS(SELECT 1 FROM auth_sessions WHERE token_hash=? AND verification_due_at>?)"
              : ""),
          [
            credential.id,
            credential.counter,
            credential.auth_epoch,
            ...(flow.session_hash ? [flow.session_hash, time()] : []),
          ],
          [
            db
              .prepare("UPDATE passkeys SET counter=? WHERE id=?")
              .bind(checked.authenticationInfo.newCounter, credential.id),
            db
              .prepare("DELETE FROM auth_sessions WHERE token_hash=?")
              .bind(oldToken ? await hash(oldToken) : ""),
            session.statement,
          ],
        );
        return response({ ok: true }, config, session.token, "");
      } catch (error) {
        if (flow.session_hash)
          await db
            .prepare("DELETE FROM auth_sessions WHERE token_hash=?")
            .bind(flow.session_hash)
            .run();
        throw error;
      }
    }
    let session;
    if (purpose === "passkeys") {
      session = await getSession(request, env);
      requireFresh(session);
      if (
        session.token_hash !== flow.session_hash ||
        session.account_id !== flow.account_id
      )
        throw new AppError(400, "Account changed. Start again.");
    }
    let checked;
    try {
      checked = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: flow.challenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpID,
        requireUserVerification: true,
        requireUserPresence: true,
        supportedAlgorithmIDs: [-7, -257],
      });
    } catch {
      throw new AppError(400, "Passkey registration failed. Start again.");
    }
    if (!checked.verified)
      throw new AppError(400, "Passkey registration failed.");
    const credential = checked.registrationInfo.credential;
    if (purpose === "passkeys") {
      await atomic(db, sessionCondition, sessionArgs(session), [
        keyStatement(db, flow, credential),
      ]);
      return response({ ok: true }, config, undefined, "");
    }
    const codes = await newCodes(db, flow.account_id);
    const epoch = flow.epoch + (purpose === "recover" ? 1 : 0);
    const signedIn = await newSession(
      db,
      flow.account_id,
      credential.id,
      epoch,
    );
    if (purpose === "register") {
      await atomic(
        db,
        "NOT EXISTS(SELECT 1 FROM accounts WHERE id=?)",
        [flow.account_id],
        [
          db
            .prepare(
              "INSERT INTO accounts(id,display_name,created_at) VALUES (?,?,?)",
            )
            .bind(flow.account_id, flow.display_name, time()),
          keyStatement(db, flow, credential),
          ...codes.statements,
          signedIn.statement,
        ],
      );
    } else {
      await atomic(
        db,
        "EXISTS(SELECT 1 FROM recovery_codes r JOIN accounts a ON a.id=r.account_id WHERE r.code_hash=? AND a.id=? AND a.auth_epoch=?)",
        [flow.recovery_hash, flow.account_id, flow.epoch],
        [
          db
            .prepare("UPDATE accounts SET auth_epoch=auth_epoch+1 WHERE id=?")
            .bind(flow.account_id),
          db
            .prepare("DELETE FROM auth_sessions WHERE account_id=?")
            .bind(flow.account_id),
          db
            .prepare("DELETE FROM passkeys WHERE account_id=?")
            .bind(flow.account_id),
          db
            .prepare("DELETE FROM recovery_codes WHERE account_id=?")
            .bind(flow.account_id),
          db
            .prepare("DELETE FROM auth_challenges WHERE account_id=?")
            .bind(flow.account_id),
          keyStatement(db, flow, credential),
          ...codes.statements,
          signedIn.statement,
        ],
      );
    }
    return response(
      { ok: true, recovery_codes: codes.codes },
      config,
      signedIn.token,
      "",
    );
  }
  if (path === "/api/auth/recovery-codes" && method === "POST") {
    const session = await getSession(request, env);
    requireFresh(session);
    const codes = await newCodes(db, session.account_id);
    await atomic(db, sessionCondition, sessionArgs(session), [
      db
        .prepare("DELETE FROM recovery_codes WHERE account_id=?")
        .bind(session.account_id),
      ...codes.statements,
    ]);
    return response({ recovery_codes: codes.codes }, config);
  }
  const keyRoute = path.match(/^\/api\/auth\/passkeys\/([A-Za-z0-9_-]+)$/);
  if (keyRoute && method === "DELETE") {
    const session = await getSession(request, env);
    requireFresh(session);
    const keyId = keyRoute[1];
    await atomic(
      db,
      `${sessionCondition} AND (SELECT COUNT(*) FROM passkeys WHERE account_id=?)>1 AND EXISTS(SELECT 1 FROM passkeys WHERE id=? AND account_id=?)`,
      [...sessionArgs(session), session.account_id, keyId, session.account_id],
      [
        db
          .prepare("DELETE FROM passkeys WHERE id=? AND account_id=?")
          .bind(keyId, session.account_id),
        db
          .prepare(
            "DELETE FROM auth_sessions WHERE credential_id=? AND account_id=?",
          )
          .bind(keyId, session.account_id),
      ],
    );
    return response({ ok: true }, config);
  }
  if (path === "/api/auth/revoke-other-sessions" && method === "POST") {
    const session = await getSession(request, env);
    requireFresh(session);
    await db
      .prepare("DELETE FROM auth_sessions WHERE account_id=? AND token_hash<>?")
      .bind(session.account_id, session.token_hash)
      .run();
    return response({ ok: true }, config);
  }
  throw new AppError(404, "Endpoint not found.");
}
