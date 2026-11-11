// Production-only secret provisioning. Secret values travel through stdin, never argv/logs.
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  chmodSync,
  existsSync,
} from "node:fs";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = path.join(homedir(), ".config/theintel.report");
mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const keyFile = path.join(dir, "production-keyring.json");
if (!existsSync(keyFile))
  writeFileSync(
    keyFile,
    JSON.stringify({
      active: "production-v1",
      keys: { "production-v1": randomBytes(64).toString("base64url") },
    }) + "\n",
    { mode: 0o600 },
  );
chmodSync(keyFile, 0o600);
const keyring = readFileSync(keyFile, "utf8").trim();
const local = parseEnv(readFileSync(path.join(root, ".env"), "utf8"));
if (!local.GROQ_API_KEY)
  throw new Error("Configure GROQ_API_KEY locally before provisioning.");
const result = spawnSync(
  path.join(root, "node_modules/.bin/wrangler"),
  ["secret", "bulk", "--env", "production"],
  {
    cwd: root,
    input: JSON.stringify({
      GROQ_API_KEY: local.GROQ_API_KEY,
      REPORT_KEM_KEYS: keyring,
    }),
    encoding: "utf8",
  },
);
if (result.status !== 0) {
  console.error("Secret provisioning failed. Exit status:", result.status);
  process.exit(result.status || 1);
}
console.log(
  "Production Worker secrets provisioned. Keyring backup is outside the repository at ~/.config/theintel.report/production-keyring.json. Keep a secure independent backup.",
);
