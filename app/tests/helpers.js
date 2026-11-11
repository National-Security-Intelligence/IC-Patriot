import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { hash, randomToken } from "../server/auth.js";
// Exercise the real SQL and route code against SQLite, with only inference replaced.
export function database() {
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

export function testEnv(db) {
  return {
    DB: db,
    APP_ORIGIN: "http://localhost:8787",
    GROQ_API_KEY: "not-a-real-key",
    REPORT_KEM_KEYS: JSON.stringify({
      active: "test",
      keys: { test: Buffer.alloc(64, 7).toString("base64url") },
    }),
    ASSETS: { fetch: async () => new Response("static") },
  };
}
export async function seedSession(db, name = "Test reviewer") {
  const id = crypto.randomUUID(),
    token = randomToken(),
    now = Date.now();
  await db
    .prepare("INSERT INTO accounts(id,display_name,created_at) VALUES (?,?,?)")
    .bind(id, name, now)
    .run();
  await db
    .prepare("INSERT INTO auth_sessions VALUES (?,?,?,?,?,?,?,?)")
    .bind(
      await hash(token),
      id,
      "fixture-credential",
      0,
      now,
      now + 3600000,
      now,
      now + 75000,
    )
    .run();
  return { id, token, cookie: "intel_session=" + token };
}
