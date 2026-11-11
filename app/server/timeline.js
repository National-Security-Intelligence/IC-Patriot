import { AppError } from "./model.js";

function field(value, name, required = false) {
  if (value === undefined && !required) return "";
  if (
    typeof value !== "string" ||
    value.length > 8000 ||
    (required && !value.trim())
  )
    throw new AppError(
      400,
      `${name} must be ${required ? "1" : "0"}–8000 characters.`,
    );
  return value.trim();
}

export function validateEntry(input) {
  const precision = input.date_precision;
  const patterns = {
    day: /^\d{4}-\d{2}-\d{2}$/,
    month: /^\d{4}-\d{2}$/,
    year: /^\d{4}$/,
    unknown: /^$/,
  };
  if (
    !Object.hasOwn(patterns, precision) ||
    typeof input.event_date !== "string" ||
    !patterns[precision].test(input.event_date)
  )
    throw new AppError(
      400,
      "Use YYYY-MM-DD, YYYY-MM, YYYY, or leave the date empty when unknown.",
    );
  if (precision !== "unknown") {
    const date =
      input.event_date +
      (precision === "year" ? "-01-01" : precision === "month" ? "-01" : "");
    const parsed = new Date(date + "T00:00:00Z");
    if (
      date.startsWith("0000") ||
      Number.isNaN(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== date
    )
      throw new AppError(400, "Enter a valid calendar date.");
  }
  if (
    typeof input.approximate !== "boolean" ||
    (precision === "unknown" && input.approximate)
  )
    throw new AppError(
      400,
      "Choose whether the date is approximate; unknown dates have no estimate.",
    );
  return {
    date_precision: precision,
    event_date: input.event_date,
    approximate: Number(input.approximate),
    account: field(input.account, "Your account", true),
    records: field(input.records, "Supporting records"),
    interpretation: field(
      input.interpretation,
      "Interpretations and questions",
    ),
  };
}

export async function timelineDetail(db, reportId) {
  const { results } = await db
    .prepare(
      "SELECT * FROM timeline_versions WHERE report_id=? ORDER BY saved_at, event_id, revision",
    )
    .bind(reportId)
    .all();
  const opened = await db.openMany("timeline_versions", results);
  const latest = new Map();
  for (const version of opened) {
    if (
      !latest.has(version.event_id) ||
      latest.get(version.event_id).revision < version.revision
    )
      latest.set(version.event_id, version);
  }
  const entries = [...latest.values()].sort(
    (a, b) =>
      (a.event_date || "99999").localeCompare(b.event_date || "99999") ||
      a.saved_at.localeCompare(b.saved_at) ||
      a.event_id.localeCompare(b.event_id),
  );
  return { entries, versions: opened };
}

export async function saveEntry(db, reportId, input, editingId) {
  const entry = validateEntry(input);
  const eventId = editingId ?? input.event_id;
  if (typeof eventId !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(eventId))
    throw new AppError(400, "A valid event ID is required.");
  const previous = await db.open(
    "timeline_versions",
    await db
      .prepare(
        "SELECT * FROM timeline_versions WHERE report_id=? AND event_id=? ORDER BY revision DESC LIMIT 1",
      )
      .bind(reportId, eventId)
      .first(),
  );
  if (!editingId && previous) {
    if (
      previous.revision === 1 &&
      Object.entries(entry).every(([key, value]) => previous[key] === value)
    )
      return;
    throw new AppError(
      409,
      "This event ID was already used. Reload before making a correction.",
    );
  }
  if (editingId && !previous)
    throw new AppError(404, "Timeline entry not found in this report.");
  if (editingId && input.revision !== previous.revision)
    throw new AppError(
      409,
      "A newer version exists. Reload before correcting this entry. Your unsaved text is still in the form.",
    );
  const note = editingId
    ? field(input.correction_note, "Correction reason", true)
    : "";
  const row = await db.seal("timeline_versions", {
    report_id: reportId,
    event_id: eventId,
    revision: (previous?.revision ?? 0) + 1,
    ...entry,
    correction_note: note,
  });
  await db
    .prepare(
      "INSERT INTO timeline_versions(report_id,event_id,revision,date_precision,event_date,approximate,account,records,interpretation,correction_note,saved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      reportId,
      eventId,
      (previous?.revision ?? 0) + 1,
      entry.date_precision,
      entry.event_date,
      entry.approximate,
      row.account,
      row.records,
      row.interpretation,
      row.correction_note,
      new Date().toISOString(),
    )
    .run();
}
