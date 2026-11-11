import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { AppError } from "./model.js";
import { base64, bytes } from "./auth.js";

const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const PREFIX = "irenc1:";
const keyCache = new Map();
function keyring(env) {
  if (typeof env.REPORT_KEM_KEYS !== "string")
    throw new AppError(503, "Report encryption keys are not configured.");
  if (keyCache.has(env.REPORT_KEM_KEYS))
    return keyCache.get(env.REPORT_KEM_KEYS);
  try {
    const value = JSON.parse(env.REPORT_KEM_KEYS),
      keys = new Map();
    if (
      !/^[A-Za-z0-9_-]{1,60}$/.test(value.active) ||
      !Object.hasOwn(value.keys, value.active)
    )
      throw 0;
    for (const [id, seed] of Object.entries(value.keys)) {
      const raw = bytes(seed);
      if (raw.length !== 64) throw 0;
      keys.set(id, ml_kem768.keygen(raw));
      raw.fill(0);
    }
    const ring = { active: value.active, keys };
    if (keyCache.size >= 4) keyCache.clear();
    keyCache.set(env.REPORT_KEM_KEYS, ring);
    return ring;
  } catch {
    throw new AppError(503, "Report encryption key configuration is invalid.");
  }
}
async function encryptionKey(sharedSecret, aad) {
  const input = await crypto.subtle.importKey(
    "raw",
    sharedSecret,
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(await crypto.subtle.digest("SHA-256", aad)),
      info: encoder.encode("theintel.report/ML-KEM-768/AES-256-GCM/v1"),
    },
    input,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function sealText(env, context, value) {
  const ring = keyring(env),
    kid = ring.active,
    pair = ring.keys.get(kid);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(pair.publicKey);
  const aad = encoder.encode(
    JSON.stringify(["theintel.report", 1, kid, context]),
  );
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  try {
    const key = await encryptionKey(sharedSecret, aad);
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
      key,
      encoder.encode(value),
    );
    return (
      PREFIX +
      JSON.stringify({
        v: 1,
        kid,
        kem: base64(cipherText),
        iv: base64(nonce),
        body: base64(new Uint8Array(encrypted)),
      })
    );
  } finally {
    sharedSecret.fill(0);
  }
}
export async function openText(env, context, value) {
  // Empty defaults contain no report content. Non-empty plaintext is never silently accepted.
  if (value === "" || value === "[]" || value === "{}" || value === null)
    return value;
  if (typeof value !== "string" || !value.startsWith(PREFIX))
    throw new AppError(
      503,
      "This record needs an explicit encrypted-data migration.",
    );
  const ring = keyring(env);
  let shared;
  try {
    const e = JSON.parse(value.slice(PREFIX.length));
    if (e.v !== 1 || !ring.keys.has(e.kid)) throw 0;
    const ct = bytes(e.kem),
      iv = bytes(e.iv);
    if (ct.length !== 1088 || iv.length !== 12) throw 0;
    shared = ml_kem768.decapsulate(ct, ring.keys.get(e.kid).secretKey);
    const aad = encoder.encode(
      JSON.stringify(["theintel.report", 1, e.kid, context]),
    );
    const key = await encryptionKey(shared, aad);
    return decoder.decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
        key,
        bytes(e.body),
      ),
    );
  } catch {
    throw new AppError(
      503,
      "This encrypted record could not be opened. No plaintext fallback was used.",
    );
  } finally {
    shared?.fill(0);
  }
}
const fields = {
  reports: ["title", "draft"],
  messages: ["content", "sources", "metadata"],
  revisions: ["content", "author", "note", "sources"],
  feedback: ["content", "reason", "reviewer"],
  review_events: ["reviewer", "note"],
  timeline_versions: [
    "account",
    "records",
    "interpretation",
    "correction_note",
  ],
  report_shares: ["snapshot"],
};
function context(table, row, field) {
  const report = table === "reports" ? row.id : row.report_id;
  const record =
    table === "timeline_versions" ? `${row.event_id}:${row.revision}` : row.id;
  if (!report || !record) throw new Error("Encrypted row identity is missing");
  return JSON.stringify([table, report, record, field]);
}
export function protectedDB(db, env) {
  async function transform(table, row, fn) {
    if (!row) return row;
    const result = { ...row };
    for (const field of fields[table] ?? [])
      if (row[field] != null)
        result[field] = await fn(env, context(table, row, field), row[field]);
    return result;
  }
  return {
    prepare: (sql) => db.prepare(sql),
    batch: (statements) => db.batch(statements),
    seal: (table, row) => transform(table, row, sealText),
    open: (table, row) => transform(table, row, openText),
    openMany: (table, rows) =>
      Promise.all(rows.map((row) => transform(table, row, openText))),
  };
}
