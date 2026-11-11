import { requireAccount, authFetch } from "./auth-client.js";
await requireAccount();
const $ = (id) => document.getElementById(id);
let snapshot = null,
  reportId = "",
  busy = false;
const make = (tag, text) => {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
};
async function api(path, method = "GET", body) {
  const r = await authFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed.");
  return data;
}
async function task(fn) {
  if (busy) return;
  busy = true;
  $("notice").hidden = true;
  document
    .querySelectorAll("button,input,select")
    .forEach((e) => (e.disabled = true));
  try {
    await fn();
  } catch (e) {
    $("notice").textContent = e.message;
    $("notice").hidden = false;
  } finally {
    busy = false;
    document
      .querySelectorAll("button,input,select")
      .forEach((e) => (e.disabled = false));
    $("preview-share").disabled = !$("share-report").value;
  }
}
function readable(value) {
  const lines = [
    value.title,
    `Draft revision ${value.revision} · ${value.status}`,
    "",
    value.draft || "No saved draft.",
    "",
    "CHRONOLOGY",
  ];
  for (const e of value.timeline)
    lines.push(
      "",
      `${e.approximate ? "Approximately " : ""}${e.event_date || "Date unknown"} (${e.date_precision})`,
      "Reported event:",
      e.account,
      "Source references:",
      e.records || "None added.",
      "Analysis and unresolved questions:",
      e.interpretation || "None added.",
    );
  return lines.join("\n");
}
async function grants() {
  const id = $("share-report").value;
  $("grants").replaceChildren();
  if (!id) return;
  const result = await api(`/api/reports/${id}/shares`);
  for (const share of result.shares) {
    const item = make("div", `Account ${share.recipient_id}`);
    item.className = "security-item";
    item.append(
      make(
        "small",
        share.revoked_at
          ? "Revoked"
          : "Read-only snapshot · " +
              new Date(share.created_at).toLocaleString(),
      ),
    );
    if (!share.revoked_at) {
      const button = make("button", "Revoke access");
      button.className = "secondary";
      button.onclick = () =>
        task(async () => {
          await api("/api/shares/" + share.id, "DELETE", {});
          await grants();
        });
      item.append(button);
    }
    $("grants").append(item);
  }
  if (!result.shares.length)
    $("grants").append(make("p", "Private. No access granted."));
}
$("share-report").onchange = () =>
  task(async () => {
    snapshot = null;
    $("preview-panel").hidden = true;
    $("recipient-id").value = "";
    $("confirm-share").checked = false;
    await grants();
  });
$("preview-share").onclick = () =>
  task(async () => {
    reportId = $("share-report").value;
    const result = await api(`/api/reports/${reportId}/share-preview`);
    snapshot = result.snapshot;
    $("share-preview").textContent = readable(snapshot);
    $("confirm-share").checked = false;
    $("preview-panel").hidden = false;
  });
$("share-form").onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    if (!snapshot || !$("confirm-share").checked) return;
    await api(`/api/reports/${reportId}/shares`, "POST", {
      recipient_id: $("recipient-id").value.trim(),
      snapshot,
      confirm_share: true,
    });
    snapshot = null;
    $("preview-panel").hidden = true;
    $("recipient-id").value = "";
    $("sharing-status").textContent =
      "Read-only access granted to the selected account.";
    await grants();
  });
};
await task(async () => {
  const reports = (await api("/api/reports")).reports;
  for (const report of reports) {
    const option = make("option", report.title);
    option.value = report.id;
    $("share-report").append(option);
  }
  const selected = localStorage.getItem("ic-patriot-report");
  if (reports.some((r) => r.id === selected))
    $("share-report").value = selected;
  await grants();
  const incoming = (await api("/api/shares")).shares;
  for (const share of incoming) {
    const item = make(
      "div",
      `Shared ${new Date(share.created_at).toLocaleString()}`,
    );
    item.className = "security-item";
    item.append(make("small", "From account " + share.owner_id));
    const button = make("button", "Open snapshot");
    button.className = "secondary";
    button.onclick = () =>
      task(async () => {
        $("received-panel").hidden = true;
        $("received-preview").textContent = "";
        const result = await api("/api/shares/" + share.id);
        $("received-preview").textContent = readable(result.snapshot);
        $("received-panel").hidden = false;
      });
    item.append(button);
    $("incoming-shares").append(item);
  }
  if (!incoming.length)
    $("incoming-shares").append(
      make("p", "No reports have been shared with this account."),
    );
});
