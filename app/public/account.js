import {
  startRegistration,
  startAuthentication,
  browserSupportsWebAuthn,
} from "./vendor/passkeys.js";
const $ = (id) => document.getElementById(id);
let busy = false,
  codes = [],
  user = null;
async function api(path, method = "GET", body) {
  const r = await fetch("/api/auth/" + path, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function notify(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
async function task(fn) {
  if (busy) return;
  busy = true;
  notify();
  $("account-status").textContent = "Waiting for your device…";
  document.querySelectorAll("button,input").forEach((e) => (e.disabled = true));
  try {
    await fn();
    $("account-status").textContent = "Ready.";
  } catch (e) {
    notify(
      e.name === "NotAllowedError"
        ? "The passkey request was cancelled or not available. You can try again."
        : e.message,
    );
    $("account-status").textContent = "No action completed.";
  } finally {
    busy = false;
    document
      .querySelectorAll("button,input")
      .forEach((e) => (e.disabled = false));
    $("finish-codes").disabled = !$("saved-codes").checked;
  }
}
function sessionChanged() {
  for (const key of [
    "ic-patriot-report",
    "ic-patriot-reviewer",
    "intel-account",
  ])
    localStorage.removeItem(key);
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("intel-session");
    channel.postMessage("changed");
    channel.close();
  }
}
function showCodes(values) {
  codes = values;
  $("codes").textContent = codes.join("\n");
  $("saved-codes").checked = false;
  $("signed-in").hidden = true;
  $("signed-out").hidden = true;
  $("recovery-kit").hidden = false;
}
async function refresh() {
  const result = await fetch("/api/auth/me", { credentials: "same-origin" });
  if (result.status === 401) {
    user = null;
    $("signed-in").hidden = true;
    $("signed-out").hidden = false;
    return;
  }
  if (!result.ok) throw new Error("Account verification is unavailable.");
  user = (await result.json()).user;
  $("signed-in").hidden = false;
  $("signed-out").hidden = true;
  $("account-name").textContent = user.display_name;
  $("account-id").textContent = user.id;
  const security = await api("security");
  $("passkeys").replaceChildren();
  for (const key of security.passkeys) {
    const item = document.createElement("div");
    item.className = "security-item";
    item.textContent = key.label;
    const time = document.createElement("small");
    time.textContent = "Added " + new Date(key.created_at).toLocaleString();
    item.append(time);
    if (security.passkeys.length > 1) {
      const remove = document.createElement("button");
      remove.className = "secondary";
      remove.textContent = "Remove this passkey";
      remove.onclick = () =>
        task(async () => {
          if (!confirm("Remove this passkey and end sessions that used it?"))
            return;
          await api("passkeys/" + key.id, "DELETE", {});
          sessionChanged();
          await refresh();
        });
      item.append(remove);
    }
    $("passkeys").append(item);
  }
  $("recovery-count").textContent =
    `${security.recovery_codes_remaining} recovery codes available.`;
}
async function register(purpose, input) {
  if (!browserSupportsWebAuthn())
    throw new Error(
      "This browser does not support passkeys. Open this site in a current Safari, Chrome, or Edge browser.",
    );
  const { options } = await api(purpose + "/options", "POST", input);
  const credential = await startRegistration({ optionsJSON: options });
  const result = await api(purpose + "/verify", "POST", {
    response: credential,
  });
  if (purpose !== "passkeys") sessionChanged();
  if (result.recovery_codes) {
    user = (await api("me")).user;
    showCodes(result.recovery_codes);
  } else await refresh();
}
$("register-form").onsubmit = (e) => {
  e.preventDefault();
  task(() => register("register", { display_name: $("display-name").value }));
};
$("recover-form").onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    const code = $("recovery-code").value.trim();
    $("recovery-code").value = "";
    await register("recover", { recovery_code: code });
  });
};
async function login(reauthenticate = false) {
  if (!browserSupportsWebAuthn())
    throw new Error("Open this site in a browser that supports passkeys.");
  const { options } = await api("login/options", "POST", { reauthenticate });
  const credential = await startAuthentication({ optionsJSON: options });
  await api("login/verify", "POST", { response: credential });
  sessionChanged();
  await refresh();
}
$("sign-in").onclick = () => task(() => login());
$("reauthenticate").onclick = () => task(() => login(true));
$("add-passkey").onclick = () => task(() => register("passkeys", {}));
$("logout").onclick = () =>
  task(async () => {
    await api("logout", "POST", {});
    sessionChanged();
    await refresh();
  });
$("rotate-codes").onclick = () =>
  task(async () => {
    if (
      !confirm(
        "Replace all previous recovery codes? You will need to save the new set.",
      )
    )
      return;
    showCodes((await api("recovery-codes", "POST", {})).recovery_codes);
  });
$("revoke-sessions").onclick = () =>
  task(async () => {
    await api("revoke-other-sessions", "POST", {});
    $("account-status").textContent = "Other sessions signed out.";
  });
$("saved-codes").onchange = () =>
  ($("finish-codes").disabled = !$("saved-codes").checked);
$("finish-codes").onclick = () =>
  task(async () => {
    if (!$("saved-codes").checked) return;
    codes = [];
    $("codes").textContent = "";
    $("recovery-kit").hidden = true;
    await refresh();
  });
$("download-codes").onclick = () => {
  const url = URL.createObjectURL(
    new Blob(
      [
        "theintel.report recovery codes\nKeep these secret. Store outside your report and repository.\n\n" +
          codes.join("\n"),
      ],
      { type: "text/plain" },
    ),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "theintel-report-recovery-codes.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
window.addEventListener("beforeunload", (e) => {
  if (codes.length || busy) {
    e.preventDefault();
    e.returnValue = "";
  }
});
const sessionChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("intel-session")
    : null;
if (sessionChannel)
  sessionChannel.onmessage = () => {
    codes = [];
    busy = false;
    document.body.replaceChildren();
    location.replace("/signin");
  };
async function verifyVisibleAccount() {
  if (busy || document.visibilityState === "hidden") return;
  const result = await fetch("/api/auth/me", { credentials: "same-origin" });
  if (result.status === 401 && user) {
    codes = [];
    document.body.replaceChildren();
    location.replace("/signin");
    return;
  }
  if (result.ok) {
    const current = (await result.json()).user;
    if (user && current.id !== user.id) {
      codes = [];
      document.body.replaceChildren();
      location.replace("/signin");
    }
  }
}
window.addEventListener("focus", () => verifyVisibleAccount().catch(() => {}));
document.addEventListener("visibilitychange", () =>
  verifyVisibleAccount().catch(() => {}),
);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) verifyVisibleAccount().catch(() => {});
});
await task(refresh);
