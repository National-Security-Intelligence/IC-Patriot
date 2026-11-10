import { AppError, generate, validateOutput } from "./model.js";
import { retrieve } from "./retrieval.js";
import { RESEARCH_TOPICS, runResearch } from "./research.js";
import { timelineDetail, saveEntry } from "./timeline.js";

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
  return report;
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
  return {
    report: publicReport(report),
    messages: messages.results.map((m) => ({
      ...m,
      sources: JSON.parse(m.sources),
      metadata: JSON.parse(m.metadata),
    })),
    feedback: feedback.results,
    revisions: revisions.results.map((r) => ({
      ...r,
      sources: JSON.parse(r.sources),
    })),
    review_events: events.results,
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
    async fetch(request, env) {
      let response;
      try {
        const url = new URL(request.url);
        // This first milestone is a loopback-only, single-operator prototype.
        // Replace this deployment gate only when authentication/authorization is implemented.
        if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
          throw new AppError(
            503,
            "IC Patriot is configured for local development only.",
          );
        if (
          request.headers.get("Origin") &&
          request.headers.get("Origin") !== url.origin
        )
          throw new AppError(403, "Cross-origin requests are not accepted.");
        if (
          !["GET", "HEAD"].includes(request.method) &&
          !request.headers.get("Content-Type")?.startsWith("application/json")
        )
          throw new AppError(415, "Use application/json.");
        response = await route(request, env, url, model, researcher);
      } catch (error) {
        response = json(
          {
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
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      return new Response(response.body, { status: response.status, headers });
    },
  };
}

async function route(request, env, url, model, researcher) {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;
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
      mode: "local single-operator prototype",
    });
  }
  if (path === "/api/reports" && method === "GET") {
    return json({
      reports: (
        await db.prepare("SELECT * FROM reports ORDER BY updated_at DESC").all()
      ).results.map(publicReport),
    });
  }
  if (path === "/api/reports" && method === "POST") {
    const input = await body(request),
      reportId = id(),
      timestamp = now();
    await db
      .prepare(
        "INSERT INTO reports(id,title,created_at,updated_at) VALUES (?,?,?,?)",
      )
      .bind(reportId, text(input.title, "Title", 120), timestamp, timestamp)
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
        const existing = await db
          .prepare(
            "SELECT content,metadata FROM messages WHERE id=? AND report_id=?",
          )
          .bind(userId, reportId)
          .first();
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
        const history = (
          await db
            .prepare(
              "SELECT id,role,content FROM messages WHERE report_id=? ORDER BY created_at,rowid",
            )
            .bind(reportId)
            .all()
        ).results;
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
        const statements = [
          db
            .prepare(
              "INSERT INTO messages(id,report_id,role,content,metadata,created_at) SELECT ?,?,?,?,?,? FROM reports WHERE id=? AND lock_token=?",
            )
            .bind(
              userId,
              reportId,
              "user",
              content,
              JSON.stringify({ mode }),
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
              checked.answer,
              sources,
              metadata,
              timestamp,
              reportId,
              token,
            ),
        ];
        if (mode === "draft") {
          statements.push(
            db
              .prepare(
                "INSERT INTO revisions(id,report_id,revision,content,author,note,sources,created_at) SELECT ?,?,?,?,?,?,?,? FROM reports WHERE id=? AND lock_token=?",
              )
              .bind(
                id(),
                reportId,
                report.revision + 1,
                checked.draft,
                "model",
                "Generated draft",
                sources,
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
              .bind(checked.draft, timestamp, reportId, token),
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
        author = text(input.reviewer, "Reviewer", 100),
        note = text(input.note, "Correction reason", 2000);
      await locked(db, reportId, async (report, token) => {
        if (input.revision !== report.revision)
          throw new AppError(
            409,
            "A newer revision exists. Reload before editing.",
          );
        const previous = await db
          .prepare(
            "SELECT sources FROM revisions WHERE report_id=? ORDER BY revision DESC LIMIT 1",
          )
          .bind(reportId)
          .first();
        await db.batch([
          db
            .prepare(
              "INSERT INTO revisions(id,report_id,revision,content,author,note,sources,created_at) VALUES (?,?,?,?,?,?,?,?)",
            )
            .bind(
              id(),
              reportId,
              report.revision + 1,
              content,
              author,
              note,
              previous?.sources ?? "[]",
              now(),
            ),
          db
            .prepare(
              "UPDATE reports SET draft=?,revision=revision+1,status='draft',updated_at=? WHERE id=? AND lock_token=?",
            )
            .bind(content, now(), reportId, token),
        ]);
      });
      return json(await detail(db, reportId));
    }
    if (action === "review" && method === "POST") {
      const input = await body(request);
      const reviewer = text(input.reviewer, "Reviewer", 100),
        note = text(input.note, "Review note", 2000);
      await locked(db, reportId, async (report, token) => {
        if (!report.draft)
          throw new AppError(400, "Generate or save a draft before reviewing.");
        if (input.revision !== report.revision)
          throw new AppError(
            409,
            "The draft changed. Review the latest revision.",
          );
        await db.batch([
          db
            .prepare(
              "UPDATE reports SET status='reviewed',updated_at=? WHERE id=? AND lock_token=?",
            )
            .bind(now(), reportId, token),
          db
            .prepare("INSERT INTO review_events VALUES (?,?,?,?,?,?,?)")
            .bind(
              id(),
              reportId,
              `revision:${report.revision}`,
              "reviewed",
              reviewer,
              note,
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
      await db
        .prepare(
          "INSERT INTO feedback(id,report_id,scope,content,reason,created_at) VALUES (?,?,?,?,?,?)",
        )
        .bind(
          id(),
          reportId,
          input.scope,
          text(input.content, "Feedback", 2000),
          text(input.reason, "Reason", 2000),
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
    const existing = await db
      .prepare("SELECT * FROM feedback WHERE id=?")
      .bind(feedbackId)
      .first();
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
    const reviewer = text(input.reviewer, "Reviewer", 100),
      note = text(input.note, "Review note", 2000),
      eventId = id(),
      timestamp = now();
    // Event and status change share a transaction, conditional on the same version.
    const result = await db.batch([
      db
        .prepare(
          "INSERT INTO review_events(id,report_id,target_id,decision,reviewer,note,created_at) SELECT ?,report_id,id,?,?,?,? FROM feedback WHERE id=? AND revision=? AND status=?",
        )
        .bind(
          eventId,
          input.decision,
          reviewer,
          note,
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
          reviewer,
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
