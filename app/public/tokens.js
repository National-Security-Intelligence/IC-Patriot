import { requireAccount, authFetch } from "./auth-client.js";
await requireAccount();
const $ = (id) => document.getElementById(id);
let busy = false;
async function api(path = "", method = "GET", body) {
  const response = await authFetch("/api/auth/tokens" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
async function task(fn) {
  if (busy) return;
  busy = true;
  $("notice").textContent = "";
  try {
    await fn();
  } catch (error) {
    $("notice").textContent = error.message;
  } finally {
    busy = false;
  }
}
async function refresh() {
  const { tokens } = await api();
  $("token-list").replaceChildren();
  for (const token of tokens) {
    const row = document.createElement("div");
    row.className = "security-item";
    const name = document.createElement("strong");
    name.textContent = token.label;
    const info = document.createElement("p");
    info.textContent =
      token.scopes.join(", ") +
      " · expires " +
      new Date(token.expires_at).toLocaleDateString() +
      (token.revoked_at ? " · revoked" : "");
    row.append(name, info);
    if (!token.revoked_at && token.expires_at > Date.now()) {
      const button = document.createElement("button");
      button.className = "secondary";
      button.textContent = "Revoke token";
      button.onclick = () =>
        task(async () => {
          await api("/" + token.id, "DELETE", {});
          await refresh();
        });
      row.append(button);
    }
    $("token-list").append(row);
  }
  if (!tokens.length) $("token-list").textContent = "No API tokens yet.";
}
$("token-form").onsubmit = (event) => {
  event.preventDefault();
  task(async () => {
    const scopes = ["reports:read"];
    if ($("token-write").checked) scopes.push("reports:write");
    if ($("token-ai").checked) scopes.push("ai:run");
    const result = await api("", "POST", {
      label: $("token-label").value,
      scopes,
      expires_in_days: Number($("token-days").value),
    });
    $("token-value").textContent = result.token;
    $("new-token").hidden = false;
    await refresh();
  });
};
$("dismiss-token").onclick = () => {
  $("token-value").textContent = "";
  $("new-token").hidden = true;
};
await task(refresh);
