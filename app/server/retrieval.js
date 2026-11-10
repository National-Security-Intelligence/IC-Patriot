const stopWords = new Set(
  "a an the and or for to of in on at with is are was were be been this that it i we you my our me can could would should please tell about how what when where why who do does did have has not from as all report draft write create help need want".split(
    " ",
  ),
);
export function searchTerms(text) {
  return [
    ...new Set(
      (text.toLowerCase().match(/[a-z0-9][a-z0-9.-]*/g) ?? []).filter(
        (t) => t.length > 2 && !stopWords.has(t),
      ),
    ),
  ].slice(0, 32);
}
export function matchQuery(text) {
  return searchTerms(text)
    .map((t) => `"${t.replaceAll('"', "")}"`)
    .join(" OR ");
}
export async function retrieve(db, query, reportId) {
  const match = matchQuery(query);
  const sources = match
    ? (
        await db
          .prepare(
            `SELECT s.* FROM sources_fts JOIN sources s ON s.id=sources_fts.id
    WHERE sources_fts MATCH ? ORDER BY bm25(sources_fts,0,2,5,1) LIMIT 6`,
          )
          .bind(match)
          .all()
      ).results
    : [];
  const local = (
    await db
      .prepare(
        "SELECT id, content, scope, reviewed_at FROM feedback WHERE report_id=? AND scope='report' AND status='approved' ORDER BY reviewed_at",
      )
      .bind(reportId)
      .all()
  ).results;
  const shared = match
    ? (
        await db
          .prepare(
            `SELECT f.id,f.content,f.scope,f.reviewed_at FROM feedback_fts JOIN feedback f ON f.id=feedback_fts.id
    WHERE feedback_fts MATCH ? AND f.scope='shared' AND f.status='approved' ORDER BY bm25(feedback_fts) LIMIT 5`,
          )
          .bind(match)
          .all()
      ).results
    : [];
  return { sources, feedback: [...local, ...shared] };
}
