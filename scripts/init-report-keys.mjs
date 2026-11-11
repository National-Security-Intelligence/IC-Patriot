import { readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
const file = new URL("../.env", import.meta.url);
const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
if (/^REPORT_KEM_KEYS=/m.test(existing))
  console.log("Existing report encryption keys preserved.");
else {
  const keyring = {
    active: "local-v1",
    keys: { "local-v1": randomBytes(64).toString("base64url") },
  };
  writeFileSync(
    file,
    existing +
      (existing.endsWith("\n") ? "" : "\n") +
      "REPORT_KEM_KEYS='" +
      JSON.stringify(keyring) +
      "'\n",
    { mode: 0o600 },
  );
  chmodSync(file, 0o600);
  console.log(
    "Created local ML-KEM-768 encryption keys in ignored .env. Back up this keyring securely; losing it makes encrypted reports unreadable.",
  );
}
