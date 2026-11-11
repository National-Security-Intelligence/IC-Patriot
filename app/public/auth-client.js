export async function authFetch(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
  });
  if (response.status === 401) {
    document.body.replaceChildren();
    location.replace("/signin");
    throw new Error("Your session ended. Sign in again.");
  }
  return response;
}
export async function requireAccount() {
  const response = await authFetch("/api/auth/me");
  if (!response.ok) throw new Error("Account verification is unavailable.");
  const { user } = await response.json();
  if (localStorage.getItem("intel-account") !== user.id) {
    for (const key of ["ic-patriot-report", "ic-patriot-reviewer"])
      localStorage.removeItem(key);
    localStorage.setItem("intel-account", user.id);
  }
  let checking = false;
  async function verify() {
    if (checking || document.visibilityState === "hidden") return;
    checking = true;
    try {
      const result = await authFetch("/api/auth/me");
      if (result.ok && (await result.json()).user.id !== user.id) {
        document.body.replaceChildren();
        location.replace("/signin");
      }
    } finally {
      checking = false;
    }
  }
  window.addEventListener("focus", () => verify().catch(() => {}));
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) verify().catch(() => {});
  });
  document.addEventListener("visibilitychange", () => verify().catch(() => {}));
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("intel-session")
      : null;
  if (channel)
    channel.onmessage = () => {
      document.body.replaceChildren();
      location.replace("/signin");
    };
  return user;
}
