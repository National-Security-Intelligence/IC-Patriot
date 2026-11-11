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
  const local = await db.openMany(
    "feedback",
    (
      await db
        .prepare(
          "SELECT * FROM feedback WHERE report_id=? AND scope='report' AND status='approved' ORDER BY reviewed_at",
        )
        .bind(reportId)
        .all()
    ).results,
  );
  const sharedRows = match
    ? await db.openMany(
        "feedback",
        (
          await db
            .prepare(
              "SELECT f.* FROM feedback f JOIN reports r ON r.id=f.report_id WHERE f.scope='shared' AND f.status='approved' AND r.owner_id=(SELECT owner_id FROM reports WHERE id=?) ORDER BY f.reviewed_at DESC",
            )
            .bind(reportId)
            .all()
        ).results,
      )
    : [];
  const terms = searchTerms(query);
  const shared = sharedRows
    .map((row) => ({
      row,
      score: terms.reduce(
        (score, term) =>
          score + (row.content.toLowerCase().includes(term) ? 1 : 0),
        0,
      ),
    }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((item) => item.row);
  const feedback = [...local, ...shared].map(
    ({ id, content, scope, reviewed_at }) => ({
      id,
      content,
      scope,
      reviewed_at,
    }),
  );
  return { sources, feedback };
}
