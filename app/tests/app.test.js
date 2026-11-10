import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createApp } from "../server/index.js";
import {
  AppError,
  buildMessages,
  validateOutput,
  generate,
} from "../server/model.js";
import { retrieve, matchQuery } from "../server/retrieval.js";

// Exercise the real SQL and route code against SQLite, with only inference replaced.
function database() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationDir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(migrationDir)
    .filter((name) => name.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync(new URL(name, migrationDir), "utf8"));
  function prepare(sql) {
    let args = [];
    const statement = {
      bind(...values) {
        args = values;
        return statement;
      },
      async first() {
        return sqlite.prepare(sql).get(...args) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...args) };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...args);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
    return statement;
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const values = [];
        for (const s of statements) values.push(await s.run());
        sqlite.exec("COMMIT");
        return values;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
    close() {
      sqlite.close();
    },
  };
}
async function fixture(t, model) {
  const db = database();
  t.after(() => db.close());
  await db
    .prepare("INSERT INTO sources VALUES (?,?,?,?,?,?,?,?)")
    .bind(
      "jm-test:1",
      "Justice Manual",
      "9-90.010 National Security",
      "National security investigations and reporting policy.",
      "https://www.justice.gov/jm",
      "2026-11-09",
      "hash",
      "doj_policy",
    )
    .run();
  await db
    .prepare("INSERT INTO sources_fts VALUES (?,?,?,?)")
    .bind(
      "jm-test:1",
      "Justice Manual",
      "9-90.010 National Security",
      "National security investigations and reporting policy.",
    )
    .run();
  const calls = [];
  const app = createApp(
    model ??
      (async (env, input) => {
        calls.push(input);
        buildMessages(input);
        return {
          answer: "What did you directly observe?",
          draft:
            input.mode === "draft"
              ? "# Draft\nReported observation; details remain unverified."
              : "",
          citations: [],
        };
      }),
  );
  const env = {
    DB: db,
    GROQ_API_KEY: "not-a-real-key",
    ASSETS: { fetch: async () => new Response("static") },
  };
  async function request(path, method = "GET", payload, headers = {}) {
    const res = await app.fetch(
      new Request("http://localhost:8787" + path, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }),
      env,
    );
    return { status: res.status, data: await res.json() };
  }
  async function report(title) {
    return (await request("/api/reports", "POST", { title })).data.report.id;
  }
  async function turn(
    reportId,
    content,
    mode = "interview",
    requestId = crypto.randomUUID(),
  ) {
    return request(`/api/reports/${reportId}/turn`, "POST", {
      content,
      mode,
      request_id: requestId,
    });
  }
  async function propose(reportId, scope, content) {
    const res = await request(`/api/reports/${reportId}/feedback`, "POST", {
      scope,
      content,
      reason: "Reviewed lesson",
    });
    assert.equal(res.status, 201);
    return res.data.feedback.find((f) => f.content === content);
  }
  async function decide(f, decision, extra = {}) {
    return request(`/api/feedback/${f.id}`, "PATCH", {
      decision,
      revision: f.revision,
      reviewer: "Test reviewer",
      note: "Test decision",
      confirm_shared: true,
      ...extra,
    });
  }
  return { db, calls, app, env, request, report, turn, propose, decide };
}

const timelineEntry = (overrides = {}) => ({
  event_id: crypto.randomUUID(),
  date_precision: "month",
  event_date: "2021-04",
  approximate: true,
  account: "I remember attending a training appointment.",
  records: "Calendar entry; original kept locally.",
  interpretation: "I need to check the exact date.",
  ...overrides,
});

test("timeline versions remain report-local and never enter model or retrieval context", async (t) => {
  const f = await fixture(t),
    a = await f.report("Timeline A"),
    b = await f.report("Timeline B");
  const entry = timelineEntry({ account: "PRIVATE_TIMELINE_SENTINEL" });
  assert.equal(
    (await f.request(`/api/reports/${a}/timeline`, "POST", entry)).status,
    201,
  );
  assert.equal(
    (await f.request(`/api/reports/${a}/timeline`, "POST", entry)).data.entries
      .length,
    1,
  );
  assert.deepEqual(
    (await f.request(`/api/reports/${b}/timeline`)).data.entries,
    [],
  );
  assert.equal(
    (
      await f.request(`/api/reports/${b}/timeline/${entry.event_id}`, "PATCH", {
        ...entry,
        revision: 1,
        correction_note: "Attempted cross-report correction",
      })
    ).status,
    404,
  );
  await f.turn(a, "Help me write clearly.");
  await f.turn(b, "Help me write clearly.");
  assert.ok(!JSON.stringify(f.calls).includes("PRIVATE_TIMELINE_SENTINEL"));
  const exportA = (await f.request(`/api/reports/${a}/export`)).data;
  assert.equal(exportA.timeline.entries[0].account, entry.account);
  assert.ok(
    !JSON.stringify(
      (await f.request(`/api/reports/${b}/export`)).data,
    ).includes("PRIVATE_TIMELINE_SENTINEL"),
  );
});

test("timeline corrections preserve originals, reject stale writes and respect report leases", async (t) => {
  const f = await fixture(t),
    a = await f.report("Correction test");
  const entry = timelineEntry();
  await f.request(`/api/reports/${a}/timeline`, "POST", entry);
  const correction = {
    ...entry,
    account: "I remember an appointment, but the month is uncertain.",
    revision: 1,
    correction_note: "Corrected my recollection.",
  };
  const path = `/api/reports/${a}/timeline/${entry.event_id}`;
  assert.equal(
    (await f.request(path, "PATCH", { ...correction, correction_note: "" }))
      .status,
    400,
  );
  const result = await f.request(path, "PATCH", correction);
  assert.equal(result.status, 200);
  assert.equal(result.data.entries[0].revision, 2);
  assert.equal(result.data.versions[0].account, entry.account);
  assert.equal(
    result.data.versions[1].correction_note,
    correction.correction_note,
  );
  assert.equal((await f.request(path, "PATCH", correction)).status, 409);
  assert.equal(
    (await f.request(`/api/reports/${a}/timeline`, "POST", entry)).status,
    409,
  );
  await f.db
    .prepare("UPDATE reports SET lock_token=?,lock_until=? WHERE id=?")
    .bind("active-test-lease", new Date(Date.now() + 60000).toISOString(), a)
    .run();
  assert.equal(
    (await f.request(path, "PATCH", { ...correction, revision: 2 })).status,
    409,
  );
  assert.equal(
    (await f.request(`/api/reports/${a}/timeline`)).data.versions.length,
    2,
  );
});

test("timeline retains partial dates, sorts unknown last, and rejects invented calendar dates", async (t) => {
  const f = await fixture(t),
    a = await f.report("Dates test");
  const path = `/api/reports/${a}/timeline`;
  for (const overrides of [
    { date_precision: "day", event_date: "2021-02-29" },
    { date_precision: "day", event_date: "2024-04-31" },
    { event_date: "2021-13" },
    { date_precision: "year", event_date: "0000" },
    { date_precision: "unknown", event_date: "2021-04" },
    { date_precision: "unknown", event_date: "", approximate: true },
    { date_precision: "month", event_date: "April 2021" },
    { account: "" },
    { records: "x".repeat(8001) },
  ])
    assert.equal(
      (await f.request(path, "POST", timelineEntry(overrides))).status,
      400,
    );
  assert.equal((await f.request(path)).data.versions.length, 0);
  for (const overrides of [
    { date_precision: "unknown", event_date: "", approximate: false },
    { date_precision: "day", event_date: "2024-02-29", approximate: false },
    { date_precision: "month", event_date: "2021-04" },
    { date_precision: "year", event_date: "2020" },
  ])
    assert.equal(
      (await f.request(path, "POST", timelineEntry(overrides))).status,
      201,
    );
  const entries = (await f.request(path)).data.entries;
  assert.deepEqual(
    entries.map((e) => e.event_date),
    ["2020", "2021-04", "2024-02-29", ""],
  );
  assert.equal(entries[1].date_precision, "month");
  assert.equal(entries[1].approximate, 1);
  assert.equal((await f.request("/api/reports/missing/timeline")).status, 404);
});

test("reports have independent histories, drafts and exports", async (t) => {
  const f = await fixture(t),
    a = await f.report("A"),
    b = await f.report("B");
  assert.equal((await f.turn(a, "ALPHA_PRIVATE_SENTINEL")).status, 200);
  await f.turn(a, "Draft report", "draft");
  assert.equal((await f.turn(b, "What should I document?")).status, 200);
  const input = f.calls.at(-1);
  assert.equal(input.report.id, b);
  assert.equal(input.history.length, 0);
  assert.equal(input.report.draft, "");
  assert.ok(!JSON.stringify(input).includes("ALPHA_PRIVATE_SENTINEL"));
  const exported = (await f.request(`/api/reports/${b}/export`)).data;
  assert.ok(exported.messages.every((m) => m.report_id === b));
  assert.equal(exported.revisions.length, 0);
  assert.ok(!JSON.stringify(exported).includes("ALPHA_PRIVATE_SENTINEL"));
});

test("pending/rejected feedback is excluded, report feedback is isolated, shared approval and revocation take effect", async (t) => {
  const f = await fixture(t),
    a = await f.report("A"),
    b = await f.report("B");
  const local = await f.propose(a, "report", "OBSERVATION_PRIVATE_CORRECTION");
  const shared = await f.propose(
    a,
    "shared",
    "Ask for observation dates in each interview.",
  );
  const rejected = await f.propose(
    a,
    "shared",
    "Observation dates should be guessed.",
  );
  await f.turn(a, "observation");
  assert.equal(f.calls.at(-1).context.feedback.length, 0);
  await f.decide(local, "approved");
  await f.decide(rejected, "rejected");
  assert.equal(
    (await f.decide(shared, "approved", { confirm_shared: false })).status,
    400,
  );
  await f.turn(b, "observation");
  assert.equal(f.calls.at(-1).context.feedback.length, 0);
  await f.turn(a, "observation");
  assert.deepEqual(
    f.calls.at(-1).context.feedback.map((x) => x.id),
    [local.id],
  );
  const approved = await f.decide(shared, "approved");
  assert.equal(approved.status, 200);
  await f.turn(b, "observation");
  assert.deepEqual(
    f.calls.at(-1).context.feedback.map((x) => x.id),
    [shared.id],
  );
  const version = approved.data.feedback.find((x) => x.id === shared.id);
  assert.equal((await f.decide(shared, "revoked")).status, 409);
  assert.equal((await f.decide(version, "revoked")).status, 200);
  await f.turn(b, "observation");
  assert.equal(f.calls.at(-1).context.feedback.length, 0);
  assert.equal(
    (
      await f.db
        .prepare("SELECT COUNT(*) n FROM review_events WHERE target_id=?")
        .bind(shared.id)
        .first()
    ).n,
    2,
  );
});

test("provider failures save no partial turn, release locks, and retries are idempotent", async (t) => {
  let fail = true,
    calls = 0;
  const f = await fixture(t, async () => {
    calls++;
    if (fail) throw new AppError(502, "Provider unavailable");
    return { answer: "Ready", draft: "", citations: [] };
  });
  const a = await f.report("A");
  assert.equal((await f.turn(a, "hello", "interview", "turn-one")).status, 502);
  let state = (await f.request(`/api/reports/${a}`)).data;
  assert.equal(state.messages.length, 0);
  assert.equal(state.report.busy, false);
  fail = false;
  assert.equal((await f.turn(a, "hello", "interview", "turn-one")).status, 200);
  assert.equal((await f.turn(a, "hello", "interview", "turn-one")).status, 200);
  assert.equal(calls, 2);
  state = (await f.request(`/api/reports/${a}`)).data;
  assert.equal(state.messages.length, 2);
  assert.equal(
    (await f.turn(a, "different", "interview", "turn-one")).status,
    409,
  );
});

test("draft corrections preserve revisions, reject stale writes, and new turns reset review status", async (t) => {
  const f = await fixture(t),
    a = await f.report("A");
  await f.turn(a, "Create draft", "draft");
  const payload = {
    content: "# Corrected draft\nThe date is unknown.",
    revision: 1,
    reviewer: "Reviewer",
    note: "Removed unsupported date",
  };
  assert.equal(
    (await f.request(`/api/reports/${a}/draft`, "PATCH", payload)).status,
    200,
  );
  assert.equal(
    (await f.request(`/api/reports/${a}/draft`, "PATCH", payload)).status,
    409,
  );
  assert.equal(
    (
      await f.request(`/api/reports/${a}/review`, "POST", {
        revision: 1,
        reviewer: "R",
        note: "Checked",
      })
    ).status,
    409,
  );
  const approved = await f.request(`/api/reports/${a}/review`, "POST", {
    revision: 2,
    reviewer: "R",
    note: "Checked",
  });
  assert.equal(approved.data.report.status, "reviewed");
  assert.equal(approved.data.revisions.length, 2);
  const updated = await f.turn(a, "Additional reported detail");
  assert.equal(updated.data.report.status, "draft");
  assert.equal(f.calls.at(-1).report.draft, payload.content);
});

test("one report cannot be modified during generation; other reports remain usable", async (t) => {
  let resolve, entered;
  const gate = new Promise((r) => (entered = r));
  const f = await fixture(t, async () => {
    entered();
    await new Promise((r) => (resolve = r));
    return { answer: "Done", draft: "", citations: [] };
  });
  const a = await f.report("A"),
    b = await f.report("B");
  const pending = f.turn(a, "First");
  await gate;
  assert.equal((await f.turn(a, "Second")).status, 409);
  assert.equal((await f.request(`/api/reports/${b}`)).status, 200);
  assert.equal(
    (
      await f.request(`/api/reports/${a}/draft`, "PATCH", {
        content: "Edit",
        revision: 0,
        reviewer: "R",
        note: "Change",
      })
    ).status,
    409,
  );
  resolve();
  assert.equal((await pending).status, 200);
});

test("retrieval ranks real passages, handles punctuation, and rejects invented citations", async (t) => {
  const f = await fixture(t),
    a = await f.report("A");
  const context = await retrieve(f.db, "9-90.010 national security", a);
  assert.equal(context.sources[0].id, "jm-test:1");
  assert.equal(context.sources[0].sha256, "hash");
  assert.equal((await retrieve(f.db, "the and I", a)).sources.length, 0);
  assert.ok(!matchQuery('" OR * DROP TABLE sources; --').includes("*"));
  assert.throws(
    () =>
      validateOutput(
        { answer: "A", draft: "", citations: ["invented"] },
        "interview",
        context.sources,
      ),
    /unknown citation/,
  );
  assert.throws(
    () =>
      validateOutput(
        { answer: "A [jm-fake:1]", draft: "", citations: [] },
        "interview",
        context.sources,
      ),
    /unknown inline/,
  );
});

test("local gate and origin checks reject remote access; responses never expose provider key", async (t) => {
  const f = await fixture(t);
  const remote = await f.app.fetch(
    new Request("https://example.com/api/reports"),
    f.env,
  );
  assert.equal(remote.status, 503);
  assert.equal(
    (
      await f.request("/api/reports", "GET", undefined, {
        Origin: "https://other.test",
      })
    ).status,
    403,
  );
  const health = await f.request("/api/health");
  assert.equal(health.data.configured, true);
  assert.ok(!JSON.stringify(health).includes("not-a-real-key"));
  assert.equal((await f.request("/api/reports/not-found")).status, 404);
});

test("context is explicitly bounded rather than silently dropping interview history", () => {
  assert.throws(
    () =>
      buildMessages({
        report: { id: "a", title: "A", draft: "" },
        history: [{ id: "m", role: "user", content: "x".repeat(100_001) }],
        content: "hi",
        mode: "interview",
        context: { sources: [], feedback: [] },
      }),
    /context budget/,
  );
});

test("statement citations use stable labels and reject shortened or unknown IDs", () => {
  const valid = validateOutput(
    {
      answer: "Ready",
      draft: "The observer reported an unlocked cabinet. [S2]",
      citations: ["S2"],
    },
    "draft",
    [],
    ["S1", "S2"],
  );
  assert.deepEqual(valid.statement_citations, ["S2"]);
  assert.deepEqual(valid.citations, []);
  assert.throws(
    () =>
      validateOutput(
        { answer: "Ready", draft: "Claim [S99]", citations: [] },
        "draft",
        [],
        ["S1"],
      ),
    /unknown inline citation/,
  );
  assert.throws(
    () =>
      validateOutput(
        {
          answer: "Ready",
          draft: "Claim [c78b6e5e-dfc7-446e-b625-1b4c131c8674]",
          citations: [],
        },
        "draft",
        [],
        ["S1"],
      ),
    /unknown inline citation/,
  );
});

test("Groq integration constrains citation choices, keeps secrets server-side, and surfaces provider failures safely", async (t) => {
  const input = {
    report: { id: "a", title: "A", draft: "" },
    history: [{ id: "private-db-id", role: "user", content: "Observation" }],
    content: "Draft this",
    mode: "draft",
    context: { sources: [], feedback: [] },
  };
  let sent;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent = { url, options };
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              answer: "Ready",
              draft: "Reported observation [S1]",
              citations: ["S1"],
            }),
          },
        },
      ],
      usage: { total_tokens: 10 },
    });
  });
  const output = await generate(
    { GROQ_API_KEY: "server-only-test-key" },
    input,
  );
  assert.equal(sent.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(
    sent.options.headers.Authorization,
    "Bearer server-only-test-key",
  );
  const payload = JSON.parse(sent.options.body);
  assert.equal(payload.model, "openai/gpt-oss-120b");
  assert.deepEqual(
    payload.response_format.json_schema.schema.properties.citations.items.enum,
    ["S1", "S2"],
  );
  assert.ok(!JSON.stringify(payload).includes("server-only-test-key"));
  assert.ok(!JSON.stringify(payload).includes("private-db-id"));
  assert.deepEqual(output.statement_citations, ["S1"]);
  globalThis.fetch.mock.mockImplementation(
    async () => new Response("sensitive provider detail", { status: 429 }),
  );
  await assert.rejects(
    generate({ GROQ_API_KEY: "test" }, input),
    (e) => e.status === 429 && !e.message.includes("sensitive"),
  );
});

test("oversized context is rejected before sending anything to Groq", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Should not call");
  });
  await assert.rejects(
    generate(
      { GROQ_API_KEY: "test" },
      {
        report: { id: "a", title: "A", draft: "" },
        history: [],
        content: "x".repeat(100001),
        mode: "interview",
        context: { sources: [], feedback: [] },
      },
    ),
    (e) => e.status === 413,
  );
  assert.equal(fetchMock.mock.callCount(), 0);
});
