import { AppError } from "./model.js";
import { readBody, requireFresh, time } from "./auth.js";

export async function shareRoute(request, env, path, session, detail) {
  const db = env.DB,
    method = request.method;
  const reportRoute = path.match(
    /^\/api\/reports\/([a-zA-Z0-9-]+)\/(shares|share-preview)$/,
  );
  if (reportRoute) {
    const [, reportId, action] = reportRoute;
    // The application gate already checks ownership; repeat it at this service boundary.
    const owned = await db
      .prepare("SELECT id FROM reports WHERE id=? AND owner_id=?")
      .bind(reportId, session.account_id)
      .first();
    if (!owned) throw new AppError(404, "Report not found.");
    if (action === "shares" && method === "GET") {
      const result = await db
        .prepare(
          "SELECT id,recipient_id,created_at,revoked_at FROM report_shares WHERE report_id=? AND owner_id=? ORDER BY created_at DESC",
        )
        .bind(reportId, session.account_id)
        .all();
      return Response.json({ shares: result.results });
    }
    if (action === "share-preview" && method === "GET") {
      const record = await detail(db, reportId);
      return Response.json({
        snapshot: {
          title: record.report.title,
          draft: record.report.draft,
          revision: record.report.revision,
          status: record.report.status,
          timeline: record.timeline.entries,
        },
        notice:
          "Only this snapshot is shared. Interview messages, feedback, and previous versions are excluded.",
      });
    }
    if (action === "shares" && method === "POST") {
      requireFresh(session);
      const input = await readBody(request);
      if (
        input.confirm_share !== true ||
        typeof input.recipient_id !== "string" ||
        input.recipient_id === session.account_id
      )
        throw new AppError(
          400,
          "Choose a different account and explicitly confirm sharing.",
        );
      const recipient = await db
        .prepare("SELECT id FROM accounts WHERE id=?")
        .bind(input.recipient_id)
        .first();
      if (!recipient)
        throw new AppError(
          400,
          "Recipient account is not available. Check their account ID.",
        );
      const record = await detail(db, reportId);
      const snapshot = {
        title: record.report.title,
        draft: record.report.draft,
        revision: record.report.revision,
        status: record.report.status,
        timeline: record.timeline.entries,
      };
      if (JSON.stringify(input.snapshot) !== JSON.stringify(snapshot))
        throw new AppError(
          409,
          "The report changed. Preview the latest snapshot before sharing.",
        );
      const id = crypto.randomUUID();
      const sealed = await db.seal("report_shares", {
        id,
        report_id: reportId,
        snapshot: JSON.stringify(snapshot),
      });
      await db
        .prepare(
          "INSERT INTO report_shares(id,report_id,owner_id,recipient_id,snapshot,created_at) VALUES (?,?,?,?,?,?)",
        )
        .bind(
          id,
          reportId,
          session.account_id,
          recipient.id,
          sealed.snapshot,
          time(),
        )
        .run();
      return Response.json({ id, recipient_id: recipient.id }, { status: 201 });
    }
  }
  if (path === "/api/shares" && method === "GET") {
    const result = await db
      .prepare(
        "SELECT id,owner_id,created_at FROM report_shares WHERE recipient_id=? AND revoked_at IS NULL ORDER BY created_at DESC",
      )
      .bind(session.account_id)
      .all();
    return Response.json({ shares: result.results });
  }
  const sharePath = path.match(/^\/api\/shares\/([a-zA-Z0-9-]+)$/);
  if (sharePath) {
    if (method === "GET") {
      const share = await db.open(
        "report_shares",
        await db
          .prepare(
            "SELECT id,report_id,owner_id,snapshot,created_at FROM report_shares WHERE id=? AND recipient_id=? AND revoked_at IS NULL",
          )
          .bind(sharePath[1], session.account_id)
          .first(),
      );
      if (!share) throw new AppError(404, "Shared report not found.");
      return Response.json({ ...share, snapshot: JSON.parse(share.snapshot) });
    }
    if (method === "DELETE") {
      const result = await db
        .prepare(
          "UPDATE report_shares SET revoked_at=? WHERE id=? AND owner_id=? AND revoked_at IS NULL",
        )
        .bind(time(), sharePath[1], session.account_id)
        .run();
      if (!result.meta.changes)
        throw new AppError(404, "Shared report not found.");
      return Response.json({ ok: true });
    }
  }
  throw new AppError(404, "Endpoint not found.");
}
