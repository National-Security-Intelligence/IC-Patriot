import { startAuthentication } from "./vendor/passkeys.js";
let account = null,
  due = 0,
  promptTimer,
  expiryTimer,
  banner = null,
  signingOut = false;
const channel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("intel-session")
    : null;
export function announceSessionChange() {
  channel?.postMessage("changed");
}
export async function refreshAccountCheck() {
  return me();
}
function clearAndRedirect() {
  document.body.replaceChildren();
  location.replace("/signin");
}
async function disconnect() {
  if (signingOut) return;
  signingOut = true;
  clearTimeout(promptTimer);
  clearTimeout(expiryTimer);
  // Clear displayed content immediately, even if the network is unavailable.
  document.body.replaceChildren();
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
  channel?.postMessage("changed");
  clearAndRedirect();
}
async function me() {
  const response = await fetch("/api/auth/me", { credentials: "same-origin" });
  if (response.status === 401) {
    await disconnect();
    throw new Error("Sign in again.");
  }
  if (!response.ok) throw new Error("Account verification is unavailable.");
  const data = await response.json();
  if (account && data.user.id !== account.id) {
    await disconnect();
    throw new Error("Account changed.");
  }
  account = data.user;
  due = Date.now() + Math.max(0, data.verification_due_at - data.server_time);
  clearTimeout(promptTimer);
  clearTimeout(expiryTimer);
  promptTimer = setTimeout(showCheck, Math.max(0, due - Date.now() - 30000));
  expiryTimer = setTimeout(
    async () => {
      try {
        await me();
      } catch {
        await disconnect();
      }
    },
    Math.max(0, due - Date.now()),
  );
  if (banner && Date.now() < due - 30000) banner.hidden = true;
  return data;
}
function showCheck() {
  if (signingOut) return;
  if (!banner) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/presence.css";
    document.head.append(link);
    banner = document.createElement("aside");
    banner.id = "presence-check";
    banner.setAttribute("role", "status");
    const title = document.createElement("strong");
    title.textContent = "Quick security check";
    const text = document.createElement("p");
    text.textContent =
      "Verify your passkey within 30 seconds to stay signed in. A failed, cancelled, or missed check signs you out. Save your work regularly.";
    const button = document.createElement("button");
    button.className = "primary";
    button.textContent = "Verify my passkey";
    const status = document.createElement("span");
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = "Waiting for your device…";
      try {
        const optionsResponse = await fetch("/api/auth/login/options", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reauthenticate: true }),
        });
        const optionsData = await optionsResponse.json();
        if (!optionsResponse.ok) throw new Error("Verification unavailable");
        const response = await startAuthentication({
          optionsJSON: optionsData.options,
        });
        if (signingOut || Date.now() >= due) return disconnect();
        const checked = await fetch("/api/auth/login/verify", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ response }),
        });
        if (!checked.ok) throw new Error("Verification failed");
        if (signingOut) return disconnect();
        await me();
        banner.hidden = true;
        channel?.postMessage({ type: "verified", account_id: account.id });
      } catch {
        await disconnect();
      } finally {
        button.disabled = false;
        status.textContent = "";
      }
    };
    banner.append(title, text, button, status);
    document.body.append(banner);
  }
  banner.hidden = false;
}
export async function authFetch(path, options = {}) {
  if (signingOut) throw new Error("Verification expired. Sign in again.");
  if (account && Date.now() >= due) await me();
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
  });
  if (
    response.status === 403 &&
    (
      await response
        .clone()
        .json()
        .catch(() => ({}))
    ).code === "network_blocked"
  ) {
    await disconnect();
    throw new Error("This network is not permitted. Reconnect directly.");
  }
  if (response.status === 401) {
    await disconnect();
    throw new Error("Your session ended. Sign in again.");
  }
  return response;
}
export async function requireAccount() {
  const { user } = await me();
  if (localStorage.getItem("intel-account") !== user.id) {
    for (const key of ["ic-patriot-report", "ic-patriot-reviewer"])
      localStorage.removeItem(key);
    localStorage.setItem("intel-account", user.id);
  }
  let checking = false;
  async function verify() {
    if (checking || document.visibilityState === "hidden" || signingOut) return;
    checking = true;
    try {
      await me();
      if (Date.now() >= due - 30000) showCheck();
    } catch {
      await disconnect();
    } finally {
      checking = false;
    }
  }
  window.addEventListener("focus", verify);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) verify();
  });
  document.addEventListener("visibilitychange", verify);
  if (channel)
    channel.onmessage = (event) => {
      if (
        event.data?.type === "verified" &&
        event.data.account_id === account.id
      )
        me().catch(disconnect);
      else clearAndRedirect();
    };
  return user;
}
