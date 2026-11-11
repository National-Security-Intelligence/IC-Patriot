import { readFile, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const production = process.argv.includes("--production");
const rows = (
  await readFile(
    path.join(root, "data/corpora/justice-manual/chunks.jsonl"),
    "utf8",
  )
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const quote = (value) => "'" + String(value ?? "").replaceAll("'", "''") + "'";
// Only the public, attributed policy snapshot is indexed. Unreviewed OCR stays out.
const statements = ["DELETE FROM sources_fts;", "DELETE FROM sources;"];
for (const row of rows) {
  const values = [
    row.id,
    row.title,
    row.section_heading,
    row.text,
    row.source_url,
    row.retrieved_at_utc,
    row.source_sha256,
    row.source_type,
  ];
  statements.push(
    `INSERT INTO sources VALUES (${values.map(quote).join(",")});`,
  );
  statements.push(
    `INSERT INTO sources_fts(id,title,section,text) VALUES (${[row.id, row.title, row.section_heading, row.text].map(quote).join(",")});`,
  );
}
await mkdir(path.join(root, ".wrangler"), { recursive: true });
const output = path.join(root, ".wrangler/rag-seed.sql");
await writeFile(output, statements.join("\n"));
const result = spawnSync(
  path.join(root, "node_modules/.bin/wrangler"),
  [
    "d1",
    "execute",
    production ? "theintel-report-production" : "ic-patriot-local",
    ...(production ? ["--remote", "--env", "production"] : ["--local"]),
    "--file",
    output,
  ],
  { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);
if (result.status !== 0) {
  console.error(
    result.stderr || result.stdout?.slice(-3000) || "Local indexing failed.",
  );
  process.exit(result.status ?? 1);
}
console.log(
  `Indexed ${rows.length} public Justice Manual passages ${production ? "in production" : "locally"}. Reports and feedback are unchanged.`,
);
