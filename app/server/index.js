import { AppError, generate, validateOutput } from "./model.js";
import { retrieve } from "./retrieval.js";
import { RESEARCH_TOPICS, runResearch } from "./research.js";
import { timelineDetail, saveEntry } from "./timeline.js";
import { authConfig, authRoute, getSession, requirePresence } from "./auth.js";
import { shareRoute } from "./sharing.js";
import { protectedDB } from "./encryption.js";
import { requireAllowedNetwork, NetworkAccessError } from "./network-policy.js";
import {
  apiPrincipal,
  tokenManagement,
  accountLimit,
  cleanupAuth,
} from "./api-access.js";

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const json = (data, status = 200) => Response.json(data, { status });
function text(value, name, max = 6000) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new AppError(400, `${name} must contain 1–${max} characters.`);
  return value.trim();
}
async function body(request) {
  const raw = await request.text();
  if (raw.length > 100_000) throw new AppError(413, "Request is too large.");
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Object required");
    return value;
  } catch {
    throw new AppError(400, "Invalid JSON request.");
  }
}
async function getReport(db, reportId) {
  const report = await db
    .prepare("SELECT * FROM reports WHERE id=?")
    .bind(reportId)
    .first();
  if (!report) throw new AppError(404, "Report not found.");
  return db.open("reports", report);
}
function publicReport(report) {
  const { lock_token, lock_until, ...rest } = report;
  return { ...rest, busy: Boolean(lock_token && lock_until > now()) };
}
async function detail(db, reportId) {
  const report = await getReport(db, reportId);
  const [messages, feedback, revisions, events] = await Promise.all([
    db
      .prepare(
        "SELECT * FROM messages WHERE report_id=? ORDER BY created_at, rowid",
      )
      .bind(reportId)
      .all(),
    db
      .prepare(
        "SELECT * FROM feedback WHERE report_id=? ORDER BY created_at DESC",
      )
      .bind(reportId)
      .all(),
    db
      .prepare(
        "SELECT * FROM revisions WHERE report_id=? ORDER BY revision DESC",
      )
      .bind(reportId)
      .all(),
    db
      .prepare(
        "SELECT * FROM review_events WHERE report_id=? ORDER BY created_at DESC",
      )
      .bind(reportId)
      .all(),
  ]);
  const openedMessages = await db.openMany("messages", messages.results);
  const openedRevisions = await db.openMany("revisions", revisions.results);
  return {
    report: publicReport(report),
    messages: openedMessages.map((m) => ({
      ...m,
      sources: JSON.parse(m.sources),
      metadata: JSON.parse(m.metadata),
    })),
    feedback: await db.openMany("feedback", feedback.results),
    revisions: openedRevisions.map((r) => ({
      ...r,
      sources: JSON.parse(r.sources),
    })),
    review_events: await db.openMany("review_events", events.results),
    timeline: await timelineDetail(db, reportId),
  };
}
async function locked(db, reportId, fn) {
  await getReport(db, reportId);
  const token = id();
  const result = await db
    .prepare(
      "UPDATE reports SET lock_token=?, lock_until=? WHERE id=? AND (lock_token IS NULL OR lock_until<?)",
    )
    .bind(token, new Date(Date.now() + 180_000).toISOString(), reportId, now())
    .run();
  if (!result.meta.changes)
    throw new AppError(
      409,
      "This report has an operation in progress. Wait for it to finish, then retry.",
    );
  try {
    return await fn(await getReport(db, reportId), token);
  } finally {
    await db
      .prepare(
        "UPDATE reports SET lock_token=NULL,lock_until=NULL WHERE id=? AND lock_token=?",
      )
      .bind(reportId, token)
      .run();
  }
}

export function createApp(model = generate, researcher = runResearch) {
  return {
    async scheduled(_controller, env) {
      await cleanupAuth(env);
    },
    async fetch(request, env) {
      env = { ...env, DB: protectedDB(env.DB, env) };
      let response;
      const requestId = crypto.randomUUID();
      try {
        const url = new URL(request.url);
        const versioned = url.pathname.startsWith("/api/v1/");
        const bearer = versioned && request.headers.has("Authorization");
        if (request.headers.has("Authorization") && !versioned)
          throw new AppError(400, "Bearer API clients must use /api/v1/.");
        const config = authConfig(env);
        if (
          env.DEPLOYMENT_MODE !== "production" &&
          !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        )
          throw new AppError(
            503,
            "IC Patriot is configured for local development only.",
          );
        if (url.origin !== config.origin) {
          if (
            env.DEPLOYMENT_MODE !== "production" &&
            ["GET", "HEAD"].includes(request.method) &&
            !url.pathname.startsWith("/api/")
          )
            return Response.redirect(
              config.origin + url.pathname + url.search,
              302,
            );
          throw new AppError(403, "Use the configured application origin.");
        }
        if (
          (request.headers.get("Origin") &&
            request.headers.get("Origin") !== config.origin) ||
          (!bearer &&
            !["GET", "HEAD"].includes(request.method) &&
            request.headers.get("Origin") !== config.origin) ||
          request.headers.get("Sec-Fetch-Site") === "cross-site"
        )
          throw new AppError(403, "Cross-origin requests are not accepted.");
        if (
          !["GET", "HEAD"].includes(request.method) &&
          !request.headers.get("Content-Type")?.startsWith("application/json")
        )
          throw new AppError(415, "Use application/json.");
        requireAllowedNetwork(request, env, url.pathname);
        if (url.pathname.startsWith("/api/auth/tokens"))
          response = await tokenManagement(request, env, url.pathname);
        else if (url.pathname.startsWith("/api/auth/"))
          response = await authRoute(request, env, url.pathname);
        else {
          if (versioned)
            url.pathname = url.pathname.replace("/api/v1/", "/api/");
          const session = versioned
            ? await apiPrincipal(request, env, url.pathname)
            : await getSession(request, env, url.pathname.startsWith("/api/"));
          if (session && url.pathname.startsWith("/api/")) {
            requirePresence(session);
            await accountLimit(env, session);
            if (
              request.method === "POST" &&
              (url.pathname === "/api/research" ||
                url.pathname.endsWith("/turn"))
            )
              await accountLimit(env, session, true);
          }
          const privatePage =
            /^\/(?:|index|timeline|research|account|sharing|shared|tokens)(?:\.html)?$/.test(
              url.pathname,
            );
          if (!session && privatePage)
            response = Response.redirect(config.origin + "/signin", 302);
          else {
            const reportPath = url.pathname.match(
              /^\/api\/reports\/([a-zA-Z0-9-]+)(?:\/|$)/,
            );
            if (reportPath) {
              const owned = await env.DB.prepare(
                "SELECT id FROM reports WHERE id=? AND owner_id=?",
              )
                .bind(reportPath[1], session.account_id)
                .first();
              if (!owned) throw new AppError(404, "Report not found.");
            }
            response = await route(
              request,
              env,
              url,
              model,
              researcher,
              session,
            );
          }
        }
      } catch (error) {
        response = json(
          {
            code:
              error instanceof NetworkAccessError
                ? "network_blocked"
                : error instanceof AppError
                  ? {
                      400: "invalid_request",
                      401: "unauthenticated",
                      403: "forbidden",
                      404: "not_found",
                      409: "conflict",
                      413: "too_large",
                      415: "unsupported_media_type",
                      428: "verification_required",
                      429: "rate_limited",
                      503: "unavailable",
                    }[error.status] || "request_failed"
                  : "internal_error",
            request_id: requestId,
            error:
              error instanceof AppError
                ? error.message
                : "An internal operation failed. Please retry.",
          },
          error instanceof AppError ? error.status : 500,
        );
        // Never log request bodies, provider responses, or credentials.
        if (!(error instanceof AppError))
          console.error("IC Patriot internal error:", error?.name ?? "Error");
      }
      const headers = new Headers(response.headers);
      headers.set("X-Request-ID", requestId);
      if (response.status === 429) headers.set("Retry-After", "60");
      if (response.status === 401 && request.url.includes("/api/v1/"))
        headers.set("WWW-Authenticate", 'Bearer realm="theintel.report"');
      if (env.DEPLOYMENT_MODE === "production")
        headers.set("Strict-Transport-Security", "max-age=86400");
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set(
        "Permissions-Policy",
        "camera=(), microphone=(), geolocation=()",
      );
      headers.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      return new Response(response.body, { status: response.status, headers });
    },
  };
}

async function route(request, env, url, model, researcher, session) {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;
  if (
    path.startsWith("/api/shares") ||
    /^\/api\/reports\/[^/]+\/(?:shares|share-preview)$/.test(path)
  )
    return shareRoute(request, env, path, session, detail);
  if (path === "/api/research" && method === "GET")
    return json({
      topics: Object.entries(RESEARCH_TOPICS).map(([id, topic]) => ({
        id,
        title: topic.title,
      })),
      scope: "public documentation standards only",
    });
  if (path === "/api/research" && method === "POST") {
    const input = await body(request);
    if (
      Object.keys(input).some((k) => k !== "topic") ||
      !Object.hasOwn(RESEARCH_TOPICS, input.topic)
    )
      throw new AppError(
        400,
        "Choose a listed topic. Personal profiles, report data, arbitrary queries, and URLs are not accepted by this research route.",
      );
    return json(
      await researcher(
        { GROQ_API_KEY: env.GROQ_API_KEY, GROQ_MODEL: env.GROQ_MODEL },
        input.topic,
      ),
    );
  }
  if (path === "/api/health" && method === "GET") {
    const count = await db.prepare("SELECT COUNT(*) AS n FROM sources").first();
    return json({
      model: env.GROQ_MODEL || "openai/gpt-oss-120b",
      configured: Boolean(env.GROQ_API_KEY),
      source_count: count.n,
      retrieval: "FTS5 ranked full-text",
      mode: "authenticated private reports",
    });
  }
  if (path === "/api/reports" && method === "GET") {
    return json({
      reports: (
        await db.openMany(
          "reports",
          (
            await db
              .prepare(
                "SELECT * FROM reports WHERE owner_id=? ORDER BY updated_at DESC",
              )
              .bind(session.account_id)
              .all()
          ).results,
        )
      ).map(publicReport),
    });
  }
  if (path === "/api/reports" && method === "POST") {
    const input = await body(request),
      reportId = id(),
      timestamp = now();
    const sealed = await db.seal("reports", {
      id: reportId,
      title: text(input.title, "Title", 120),
    });
    await db
      .prepare(
        "INSERT INTO reports(id,title,created_at,updated_at,owner_id) VALUES (?,?,?,?,?)",
      )
      .bind(reportId, sealed.title, timestamp, timestamp, session.account_id)
      .run();
    return json(await detail(db, reportId), 201);
  }
  const timelineRoute = path.match(
    /^\/api\/reports\/([a-zA-Z0-9-]+)\/timeline(?:\/([a-zA-Z0-9-]+))?$/,
  );
  if (timelineRoute) {
    const [, reportId, eventId] = timelineRoute;
    await getReport(db, reportId);
    if (method === "GET" && !eventId)
      return json(await timelineDetail(db, reportId));
    if ((method === "POST" && !eventId) || (method === "PATCH" && eventId)) {
      const input = await body(request);
      await locked(db, reportId, () => saveEntry(db, reportId, input, eventId));
      return json(
        await timelineDetail(db, reportId),
        method === "POST" ? 201 : 200,
      );
    }
    throw new AppError(405, "Method not allowed.");
  }
  const reportRoute = path.match(
    /^\/api\/reports\/([a-zA-Z0-9-]+)(?:\/(turn|draft|review|feedback|export))?$/,
  );
  if (reportRoute) {
    const [, reportId, action] = reportRoute;
    if ((!action || action === "export") && method === "GET")
      return json(await detail(db, reportId));
    if (action === "turn" && method === "POST") {
      const input = await body(request);
      const content = text(input.content, "Message", 8000);
      const requestId = text(input.request_id, "Request ID", 80);
      if (!/^[a-zA-Z0-9-]+$/.test(requestId))
        throw new AppError(400, "Invalid request ID.");
      const mode = input.mode ?? "interview";
      if (!["interview", "draft"].includes(mode))
        throw new AppError(400, "Invalid turn mode.");
      const userId = `${reportId}:${requestId}:user`,
        assistantId = `${reportId}:${requestId}:assistant`;
      await locked(db, reportId, async (report, token) => {
        const existing = await db.open(
          "messages",
          await db
            .prepare("SELECT * FROM messages WHERE id=? AND report_id=?")
            .bind(userId, reportId)
            .first(),
        );
        if (existing) {
          if (
            existing.content !== content ||
            JSON.parse(existing.metadata).mode !== mode
          )
            throw new AppError(
              409,
              "This request ID was already used for different content.",
            );
          return;
        }
        const history = await db.openMany(
          "messages",
          (
            await db
              .prepare(
                "SELECT id,report_id,role,content FROM messages WHERE report_id=? ORDER BY created_at,rowid",
              )
              .bind(reportId)
              .all()
          ).results,
        );
        const started = Date.now();
        // Recent user turns improve follow-up retrieval without consulting another report.
        const query = [
          content,
          ...history
            .filter((m) => m.role === "user")
            .slice(-2)
            .map((m) => m.content),
        ].join(" ");
        const context = await retrieve(db, query, reportId);
        const retrievalMs = Date.now() - started;
        const output = await model(env, {
          report,
          history,
          content,
          mode,
          context,
        });
        const statementMap = Object.fromEntries(
          [
            ...history.filter((m) => m.role === "user").map((m) => m.id),
            userId,
          ].map((id, i) => [`S${i + 1}`, id]),
        );
        const checked = validateOutput(
          {
            ...output,
            citations: [
              ...output.citations,
              ...(output.statement_citations ?? []),
            ],
          },
          mode,
          context.sources,
          Object.keys(statementMap),
        );
        const timestamp = now();
        const metadata = JSON.stringify({
          mode,
          model: env.GROQ_MODEL || "openai/gpt-oss-120b",
          elapsed_ms: Date.now() - started,
          retrieval_ms: retrievalMs,
          usage: output.usage ?? {},
          citations: checked.citations,
          statement_citations: checked.statement_citations,
          statement_ids: statementMap,
          applied_feedback: context.feedback,
        });
        const sources = JSON.stringify(context.sources);
        const userRow = await db.seal("messages", {
          id: userId,
          report_id: reportId,
          content,
          metadata: JSON.stringify({ mode }),
        });
        const assistantRow = await db.seal("messages", {
          id: assistantId,
          report_id: reportId,
          content: checked.answer,
          sources,
          metadata,
        });
        const statements = [
          db
            .prepare(
              "INSERT INTO messages(id,report_id,role,content,metadata,created_at) SELECT ?,?,?,?,?,? FROM reports WHERE id=? AND lock_token=?",
            )
            .bind(
              userId,
              reportId,
              "user",
              userRow.content,
              userRow.metadata,
              timestamp,
              reportId,
              token,
            ),
          db
            .prepare(
              "INSERT INTO messages(id,report_id,role,content,sources,metadata,created_at) SELECT ?,?,?,?,?,?,? FROM reports WHERE id=? AND lock_token=?",
            )
            .bind(
              assistantId,
              reportId,
              "assistant",
              assistantRow.content,
              assistantRow.sources,
              assistantRow.metadata,
              timestamp,
              reportId,
              token,
            ),
        ];
        if (mode === "draft") {
          const revisionId = id();
          const revisionRow = await db.seal("revisions", {
            id: revisionId,
            report_id: reportId,
            content: checked.draft,
            author: "model",
            note: "Generated draft",
            sources,
          });
          const reportRow = await db.seal("reports", {
            id: reportId,
            draft: checked.draft,
          });
          statements.push(
            db
              .prepare(
                "INSERT INTO revisions(id,report_id,revision,content,author,note,sources,created_at) SELECT ?,?,?,?,?,?,?,? FROM reports WHERE id=? AND lock_token=?",
              )
              .bind(
                revisionId,
                reportId,
                report.revision + 1,
                revisionRow.content,
                revisionRow.author,
                revisionRow.note,
                revisionRow.sources,
                timestamp,
                reportId,
                token,
              ),
          );
          statements.push(
            db
              .prepare(
                "UPDATE reports SET draft=?,revision=revision+1,status='draft',updated_at=? WHERE id=? AND lock_token=?",
              )
              .bind(reportRow.draft, timestamp, reportId, token),
          );
        } else
          statements.push(
            db
              .prepare(
                "UPDATE reports SET status='draft',updated_at=? WHERE id=? AND lock_token=?",
              )
              .bind(timestamp, reportId, token),
          );
        const results = await db.batch(statements);
        if (!results[0].meta.changes)
          throw new AppError(
            409,
            "The report changed while generating. Nothing was saved; please retry.",
          );
      });
      return json(await detail(db, reportId));
    }
    if (action === "draft" && method === "PATCH") {
      const input = await body(request);
      const content = text(input.content, "Draft", 40_000),
        author = `${session.display_name} [${session.account_id}]`,
        note = text(input.note, "Correction reason", 2000);
      await locked(db, reportId, async (report, token) => {
        if (input.revision !== report.revision)
          throw new AppError(
            409,
            "A newer revision exists. Reload before editing.",
          );
        const previous = await db.open(
          "revisions",
          await db
            .prepare(
              "SELECT id,report_id,sources FROM revisions WHERE report_id=? ORDER BY revision DESC LIMIT 1",
            )
            .bind(reportId)
            .first(),
        );
        const revisionId = id();
        const revisionRow = await db.seal("revisions", {
          id: revisionId,
          report_id: reportId,
          content,
          author,
          note,
          sources: previous?.sources ?? "[]",
        });
        const reportRow = await db.seal("reports", {
          id: reportId,
          draft: content,
        });
        await db.batch([
          db
            .prepare(
              "INSERT INTO revisions(id,report_id,revision,content,author,note,sources,created_at) VALUES (?,?,?,?,?,?,?,?)",
            )
            .bind(
              revisionId,
              reportId,
              report.revision + 1,
              revisionRow.content,
              revisionRow.author,
              revisionRow.note,
              revisionRow.sources,
              now(),
            ),
          db
            .prepare(
              "UPDATE reports SET draft=?,revision=revision+1,status='draft',updated_at=? WHERE id=? AND lock_token=?",
            )
            .bind(reportRow.draft, now(), reportId, token),
        ]);
      });
      return json(await detail(db, reportId));
    }
    if (action === "review" && method === "POST") {
      const input = await body(request);
      const reviewer = `${session.display_name} [${session.account_id}]`,
        note = text(input.note, "Review note", 2000);
      await locked(db, reportId, async (report, token) => {
        if (!report.draft)
          throw new AppError(400, "Generate or save a draft before reviewing.");
        if (input.revision !== report.revision)
          throw new AppError(
            409,
            "The draft changed. Review the latest revision.",
          );
        const eventId = id(),
          eventRow = await db.seal("review_events", {
            id: eventId,
            report_id: reportId,
            reviewer,
            note,
          });
        await db.batch([
          db
            .prepare(
              "UPDATE reports SET status='reviewed',updated_at=? WHERE id=? AND lock_token=?",
            )
            .bind(now(), reportId, token),
          db
            .prepare("INSERT INTO review_events VALUES (?,?,?,?,?,?,?)")
            .bind(
              eventId,
              reportId,
              `revision:${report.revision}`,
              "reviewed",
              eventRow.reviewer,
              eventRow.note,
              now(),
            ),
        ]);
      });
      return json(await detail(db, reportId));
    }
    if (action === "feedback" && method === "POST") {
      await getReport(db, reportId);
      const input = await body(request);
      if (!["report", "shared"].includes(input.scope))
        throw new AppError(400, "Choose a valid feedback scope.");
      const feedbackId = id(),
        feedbackRow = await db.seal("feedback", {
          id: feedbackId,
          report_id: reportId,
          content: text(input.content, "Feedback", 2000),
          reason: text(input.reason, "Reason", 2000),
        });
      await db
        .prepare(
          "INSERT INTO feedback(id,report_id,scope,content,reason,created_at) VALUES (?,?,?,?,?,?)",
        )
        .bind(
          feedbackId,
          reportId,
          input.scope,
          feedbackRow.content,
          feedbackRow.reason,
          now(),
        )
        .run();
      return json(await detail(db, reportId), 201);
    }
  }
  const feedbackRoute = path.match(/^\/api\/feedback\/([a-zA-Z0-9-]+)$/);
  if (feedbackRoute && method === "PATCH") {
    const input = await body(request),
      feedbackId = feedbackRoute[1];
    const existing = await db.open(
      "feedback",
      await db
        .prepare(
          "SELECT f.* FROM feedback f JOIN reports r ON r.id=f.report_id WHERE f.id=? AND r.owner_id=?",
        )
        .bind(feedbackId, session.account_id)
        .first(),
    );
    if (!existing) throw new AppError(404, "Feedback not found.");
    const allowed =
      existing.status === "pending"
        ? ["approved", "rejected"]
        : existing.status === "approved"
          ? ["revoked"]
          : [];
    if (!allowed.includes(input.decision))
      throw new AppError(409, "This feedback decision is no longer available.");
    if (
      input.decision === "approved" &&
      existing.scope === "shared" &&
      input.confirm_shared !== true
    )
      throw new AppError(
        400,
        "Confirm that shared guidance contains no report-specific facts or personal information.",
      );
    const reviewer = `${session.display_name} [${session.account_id}]`,
      note = text(input.note, "Review note", 2000),
      eventId = id(),
      timestamp = now();
    const eventRow = await db.seal("review_events", {
      id: eventId,
      report_id: existing.report_id,
      reviewer,
      note,
    });
    const feedbackRow = await db.seal("feedback", {
      id: feedbackId,
      report_id: existing.report_id,
      reviewer,
    });
    // Event and status change share a transaction, conditional on the same version.
    const result = await db.batch([
      db
        .prepare(
          "INSERT INTO review_events(id,report_id,target_id,decision,reviewer,note,created_at) SELECT ?,report_id,id,?,?,?,? FROM feedback WHERE id=? AND revision=? AND status=?",
        )
        .bind(
          eventId,
          input.decision,
          eventRow.reviewer,
          eventRow.note,
          timestamp,
          feedbackId,
          input.revision,
          existing.status,
        ),
      db
        .prepare(
          "UPDATE feedback SET status=?,reviewer=?,reviewed_at=?,revision=revision+1 WHERE id=? AND revision=? AND status=?",
        )
        .bind(
          input.decision,
          feedbackRow.reviewer,
          timestamp,
          feedbackId,
          input.revision,
          existing.status,
        ),
    ]);
    if (!result[1].meta.changes)
      throw new AppError(409, "Feedback changed. Reload before reviewing.");
    return json(await detail(db, existing.report_id));
  }
  if (path.startsWith("/api/")) throw new AppError(404, "Endpoint not found.");
  if (!["GET", "HEAD"].includes(method))
    throw new AppError(405, "Method not allowed.");
  return env.ASSETS.fetch(request);
}
export default createApp();
