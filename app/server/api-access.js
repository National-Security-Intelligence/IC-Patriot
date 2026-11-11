import { AppError } from "./model.js";
import {
  atomic,
  getSession,
  hash,
  randomToken,
  readBody,
  requireFresh,
  requirePresence,
  time,
} from "./auth.js";

const SCOPES = ["reports:read", "reports:write", "ai:run"];
export async function tokenManagement(request, env, path) {
  const s = await getSession(request, env),
    db = env.DB;
  if (path === "/api/auth/tokens" && request.method === "GET") {
    const rows = await db
      .prepare(
        "SELECT id,label,scopes,created_at,expires_at,last_used_at,revoked_at FROM api_tokens WHERE account_id=? ORDER BY created_at DESC",
      )
      .bind(s.account_id)
      .all();
    return Response.json({
      tokens: rows.results.map((row) => ({
        ...row,
        scopes: JSON.parse(row.scopes),
      })),
    });
  }
  requireFresh(s);
  requirePresence(s);
  if (path === "/api/auth/tokens" && request.method === "POST") {
    const input = await readBody(request);
    if (
      typeof input.label !== "string" ||
      !input.label.trim() ||
      input.label.length > 80
    )
      throw new AppError(400, "Name this API token using 1–80 characters.");
    if (
      !Array.isArray(input.scopes) ||
      !input.scopes.length ||
      input.scopes.some((scope) => !SCOPES.includes(scope))
    )
      throw new AppError(400, "Choose valid API scopes.");
    if (!input.scopes.includes("reports:read"))
      throw new AppError(
        400,
        "Report read access is required because write responses include the updated report.",
      );
    if (
      !Number.isInteger(input.expires_in_days) ||
      input.expires_in_days < 1 ||
      input.expires_in_days > 90
    )
      throw new AppError(400, "Token lifetime must be 1–90 days.");
    const token = "irapi_" + randomToken(),
      id = crypto.randomUUID(),
      expires = time() + input.expires_in_days * 86400000;
    // Fresh-session and account-epoch checks share the insertion transaction.
    await atomic(
      db,
      `EXISTS(SELECT 1 FROM auth_sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.account_id=? AND s.auth_epoch=a.auth_epoch AND s.expires_at>? AND s.authenticated_at>? AND s.verification_due_at>?) AND (SELECT COUNT(*) FROM api_tokens WHERE account_id=? AND revoked_at IS NULL AND expires_at>?)<20`,
      [
        s.token_hash,
        s.account_id,
        time(),
        time() - 300000,
        time(),
        s.account_id,
        time(),
      ],
      [
        db
          .prepare(
            "INSERT INTO api_tokens(id,token_hash,account_id,auth_epoch,label,scopes,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            await hash(token),
            s.account_id,
            s.auth_epoch,
            input.label.trim(),
            JSON.stringify([...new Set(input.scopes)]),
            time(),
            expires,
          ),
      ],
    );
    return Response.json({ id, token, expires_at: expires }, { status: 201 });
  }
  const match = path.match(/^\/api\/auth\/tokens\/([a-zA-Z0-9-]+)$/);
  if (match && request.method === "DELETE") {
    const result = await db
      .prepare(
        "UPDATE api_tokens SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL",
      )
      .bind(time(), match[1], s.account_id)
      .run();
    if (!result.meta.changes) throw new AppError(404, "API token not found.");
    return Response.json({ ok: true });
  }
  throw new AppError(404, "Endpoint not found.");
}

export async function apiPrincipal(request, env, path) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer (irapi_[A-Za-z0-9_-]{43})$/);
  if (!match || request.headers.get("Cookie"))
    throw new AppError(
      401,
      "Use one valid bearer API token without session cookies.",
    );
  const row = await env.DB.prepare(
    `SELECT t.*,a.display_name FROM api_tokens t JOIN accounts a ON a.id=t.account_id
    WHERE t.token_hash=? AND t.revoked_at IS NULL AND t.expires_at>? AND t.auth_epoch=a.auth_epoch`,
  )
    .bind(await hash(match[1]), time())
    .first();
  if (!row)
    throw new AppError(401, "API token is invalid, expired, or revoked.");
  const method = request.method,
    scopes = JSON.parse(row.scopes);
  let required;
  if (
    method === "GET" &&
    (/^\/api\/reports(?:\/[a-zA-Z0-9-]+(?:\/(?:export|timeline))?)?$/.test(
      path,
    ) ||
      path === "/api/health")
  )
    required = ["reports:read"];
  if (
    method === "POST" &&
    (path === "/api/reports" ||
      /^\/api\/reports\/[a-zA-Z0-9-]+\/(?:timeline|feedback)$/.test(path))
  )
    required = ["reports:read", "reports:write"];
  if (
    method === "PATCH" &&
    /^\/api\/reports\/[a-zA-Z0-9-]+\/(?:draft|timeline\/[a-zA-Z0-9-]+)$/.test(
      path,
    )
  )
    required = ["reports:read", "reports:write"];
  if (method === "POST" && /^\/api\/reports\/[a-zA-Z0-9-]+\/turn$/.test(path))
    required = ["reports:read", "reports:write", "ai:run"];
  if (path === "/api/research" && ["GET", "POST"].includes(method))
    required = ["ai:run"];
  if (!required)
    throw new AppError(
      403,
      "This operation requires an interactive passkey session.",
    );
  if (required.some((scope) => !scopes.includes(scope)))
    throw new AppError(403, "API token lacks the required scope.");
  await env.DB.prepare("UPDATE api_tokens SET last_used_at=? WHERE id=?")
    .bind(time(), row.id)
    .run();
  return {
    account_id: row.account_id,
    display_name: row.display_name + " (API)",
    auth_epoch: row.auth_epoch,
    api_token_id: row.id,
  };
}

export async function accountLimit(env, session, isAI = false) {
  const now = time(),
    window = Math.floor(now / 60000);
  const bucket = await hash(
    `account:${session.account_id}:${isAI ? "ai" : "api"}:${window}`,
  );
  const row = await env.DB.prepare(
    "INSERT INTO auth_rate_limits(bucket,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count",
  )
    .bind(bucket, now + 300000)
    .first();
  if (row.count > (isAI ? 10 : 120))
    throw new AppError(
      429,
      "Account request limit reached. Retry after one minute.",
    );
}

export async function cleanupAuth(env) {
  const now = time();
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM auth_sessions WHERE expires_at<? OR last_seen<?",
    ).bind(now, now - 1800000),
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at<?").bind(now),
    env.DB.prepare("DELETE FROM auth_rate_limits WHERE expires_at<?").bind(now),
    env.DB.prepare(
      "DELETE FROM api_tokens WHERE expires_at<? OR revoked_at<?",
    ).bind(now - 30 * 86400000, now - 30 * 86400000),
  ]);
}
