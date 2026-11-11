import { requireAccount, authFetch } from "./auth-client.js";
const authenticatedUser = await requireAccount();
const $ = (id) => document.getElementById(id);
let current = null,
  reports = [],
  busy = false,
  selectedMessage = null,
  reviewAction = null,
  pendingTurn = null;
const node = (tag, className, value) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (value != null) e.textContent = value;
  return e;
};
const date = (value) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function notice(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
  if (message) $("notice").scrollIntoView({ block: "nearest" });
}
function hasUnsavedEdits() {
  return (
    current &&
    ($("draft-editor").value !== current.report.draft ||
      $("message").value.trim() ||
      $("feedback-text").value.trim() ||
      $("feedback-reason").value.trim())
  );
}
function clearReportInputs() {
  for (const field of ["message", "feedback-text", "feedback-reason"])
    $(field).value = "";
  $("feedback-scope").value = "report";
}
async function api(path, options = {}) {
  const response = await authFetch(path, {
    ...options,
    headers: { "Content-Type": "application/json" },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function button(label, fn, className = "secondary") {
  const b = node("button", className, label);
  b.type = "button";
  b.disabled = busy;
  b.addEventListener("click", fn);
  return b;
}
function setBusy(value) {
  busy = value;
  document.querySelectorAll("button").forEach((b) => (b.disabled = value));
  if (!value) {
    const absent = !current;
    for (const key of ["send", "export", "generate-draft", "propose-feedback"])
      $(key).disabled = absent;
    $("save-draft").disabled = absent || !$("draft-editor").value.trim();
    $("review-draft").disabled =
      absent ||
      !current.report.draft ||
      $("draft-editor").value !== current.report.draft;
  }
  $("message").disabled = value || !current;
  $("draft-editor").disabled = value || !current;
}
async function task(fn) {
  if (busy) return;
  notice();
  setBusy(true);
  try {
    await fn();
  } catch (error) {
    notice(error.message);
  } finally {
    setBusy(false);
  }
}
async function refreshList() {
  reports = (await api("/api/reports")).reports;
  $("report-count").textContent = reports.length;
  const list = $("report-list");
  list.replaceChildren();
  for (const report of reports) {
    const b = button(
      report.title,
      () => task(() => load(report.id)),
      "report-item" + (current?.report.id === report.id ? " active" : ""),
    );
    b.append(
      node(
        "small",
        "",
        `${report.status === "reviewed" ? "Reviewed" : "Draft"} · ${date(report.updated_at)}`,
      ),
    );
    b.setAttribute("aria-current", String(current?.report.id === report.id));
    list.append(b);
  }
  if (!reports.length)
    list.append(
      node(
        "p",
        "empty-note",
        "No reports yet. Start with a fictional scenario.",
      ),
    );
}
async function load(id) {
  if (
    hasUnsavedEdits() &&
    !confirm(
      "Discard unsaved inputs and draft changes before switching reports?",
    )
  )
    return;
  current = await api(`/api/reports/${id}`);
  selectedMessage = null;
  pendingTurn = null;
  clearReportInputs();
  localStorage.setItem("ic-patriot-report", id);
  render();
  await refreshList();
}
function render() {
  if (!current) {
    renderMessages();
    return;
  }
  const r = current.report;
  $("report-title").textContent = r.title;
  $("report-subtitle").textContent =
    `Created ${date(r.created_at)} · Separate interview and revision history`;
  $("report-status").hidden = false;
  $("report-status").textContent =
    r.status === "reviewed" ? "Human reviewed" : "Draft";
  $("report-status").className = "badge " + r.status;
  $("revision-tag").textContent = r.revision ? `· v${r.revision}` : "";
  $("draft-state").textContent = r.revision
    ? `Revision ${r.revision} · ${r.status === "reviewed" ? "Reviewed" : "Awaiting review"}`
    : "No draft yet";
  $("draft-editor").value = r.draft;
  renderMessages();
  renderSources();
  renderFeedback();
  renderHistory();
}
function renderMessages() {
  const container = $("messages");
  container.replaceChildren();
  if (!current?.messages.length) {
    const welcome = node("div", "welcome");
    welcome.append(
      node("div", "welcome-icon", "¶"),
      node(
        "h2",
        "",
        current
          ? "Build a clear, sourced record."
          : "One report. A fresh conversation.",
      ),
      node(
        "p",
        "",
        current
          ? "Describe the event in your own words. The assistant will ask for missing details and keep observations separate from interpretations."
          : "Create a report to start an interview, inspect supporting references, and review every improvement.",
      ),
    );
    if (current)
      welcome.append(
        button(
          "Help me start a neutral incident report",
          () => {
            $("message").value =
              "Help me start a neutral incident report. Ask me one question at a time.";
            $("message").focus();
          },
          "starter",
        ),
      );
    container.append(welcome);
    return;
  }
  let statementNumber = 0;
  for (const message of current.messages) {
    const article = node("article", "message " + message.role),
      heading = node("div", "message-heading");
    heading.append(
      node("span", "avatar", message.role === "user" ? "Y" : "P"),
      node(
        "span",
        "",
        message.role === "user" ? `YOU · S${++statementNumber}` : "IC PATRIOT",
      ),
    );
    article.append(heading, node("div", "message-text", message.content));
    if (message.role === "assistant") {
      const meta = node("div", "message-meta");
      meta.append(
        button(
          `${message.sources.length} passages · inspect`,
          () => {
            selectedMessage = message.id;
            renderSources();
          },
          "source-link",
        ),
      );
      if (message.metadata.elapsed_ms != null)
        meta.append(
          node(
            "span",
            "",
            `${(message.metadata.elapsed_ms / 1000).toFixed(1)}s · ${message.metadata.applied_feedback?.length ?? 0} feedback items`,
          ),
        );
      article.append(meta);
    }
    container.append(article);
  }
  container.scrollTop = container.scrollHeight;
}
function renderSources() {
  const message =
    current?.messages.find((m) => m.id === selectedMessage) ??
    current?.messages.filter((m) => m.role === "assistant").at(-1);
  const sources = message?.sources ?? [],
    cited = new Set(message?.metadata.citations ?? []);
  $("source-count").textContent = sources.length;
  $("sources").replaceChildren();
  if (!sources.length)
    $("sources").append(
      node(
        "p",
        "empty-note",
        "No matching reference passages for this response. The assistant should acknowledge gaps.",
      ),
    );
  for (const source of sources) {
    const card = node("details", "source-card"),
      summary = node("summary", "", source.section || source.title);
    summary.append(
      node(
        "span",
        "source-badge",
        cited.has(source.id)
          ? "CITED IN RESPONSE · DOJ POLICY"
          : "RETRIEVED · DOJ POLICY",
      ),
    );
    const body = node("div", "source-body", source.text),
      link = node("a", "", "Open source ↗");
    const target = new URL(source.url);
    if (target.protocol === "https:") {
      link.href = target.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      body.append(link);
    }
    body.append(
      node(
        "small",
        "",
        `Snapshot: ${date(source.retrieved_at)}\nID: ${source.id}\nSHA-256: ${source.sha256}`,
      ),
    );
    card.append(summary, body);
    $("sources").append(card);
  }
  $("applied-feedback").replaceChildren();
  const applied = message?.metadata.applied_feedback ?? [];
  if (applied.length) {
    const d = node("details");
    d.append(
      node("summary", "", `${applied.length} approved feedback items used`),
    );
    for (const f of applied)
      d.append(
        node(
          "p",
          "",
          `${f.scope === "shared" ? "Reusable" : "This report"}: ${f.content}`,
        ),
      );
    $("applied-feedback").append(d);
  }
}
function renderFeedback() {
  $("pending-count").textContent = current.feedback.filter(
    (f) => f.status === "pending",
  ).length;
  $("feedback-list").replaceChildren();
  for (const f of current.feedback) {
    const card = node("article", "feedback-card");
    card.append(
      node(
        "span",
        "feedback-status " + f.status,
        `${f.status} · ${f.scope === "shared" ? "reusable guidance" : "this report"}`,
      ),
      node("p", "", f.content),
      node("small", "", f.reason),
    );
    if (f.reviewer)
      card.append(node("small", "", `${f.reviewer} · ${date(f.reviewed_at)}`));
    const actions = node("div", "feedback-actions");
    for (const decision of f.status === "pending"
      ? ["approved", "rejected"]
      : f.status === "approved"
        ? ["revoked"]
        : []) {
      const label = {
        approved: "Approve",
        rejected: "Reject",
        revoked: "Revoke",
      }[decision];
      actions.append(
        button(label, () =>
          openReview(
            `${label} feedback`,
            f.content,
            async (info) => {
              current = await api(`/api/feedback/${f.id}`, {
                method: "PATCH",
                body: { ...info, decision, revision: f.revision },
              });
              renderFeedback();
              renderHistory();
            },
            decision === "approved" && f.scope === "shared",
          ),
        ),
      );
    }
    card.append(actions);
    $("feedback-list").append(card);
  }
}
function renderHistory() {
  const list = $("revision-history");
  list.replaceChildren();
  for (const r of current.revisions) {
    const detail = node("details", "revision-item");
    detail.append(
      node(
        "summary",
        "",
        `v${r.revision} · ${r.author} · ${date(r.created_at)}`,
      ),
      node("small", "", r.note),
      node("pre", "", r.content),
    );
    list.append(detail);
  }
  for (const event of current.review_events)
    list.append(
      node(
        "p",
        "revision-item",
        `${event.decision} · ${event.reviewer} · ${date(event.created_at)}\n${event.note}`,
      ),
    );
  if (!current.revisions.length)
    list.append(
      node(
        "p",
        "empty-note",
        "Draft revisions and human review decisions will appear here.",
      ),
    );
}
function tab(view) {
  for (const name of ["chat", "draft"]) {
    $(`${name}-view`).hidden = name !== view;
    $(`${name}-tab`).setAttribute("aria-selected", String(name === view));
  }
}
function openReview(title, description, fn, shared = false) {
  reviewAction = fn;
  $("review-title").textContent = title;
  $("review-description").textContent = description;
  $("reviewer").value = authenticatedUser.display_name;
  $("review-note").value = "";
  $("shared-confirm").checked = false;
  $("shared-confirm-label").hidden = !shared;
  $("shared-confirm").required = shared;
  $("review-dialog").showModal();
}
async function sendTurn(mode, content) {
  const reportId = current.report.id;
  if (
    !pendingTurn ||
    pendingTurn.content !== content ||
    pendingTurn.mode !== mode ||
    pendingTurn.reportId !== reportId
  )
    pendingTurn = { reportId, content, mode, request_id: crypto.randomUUID() };
  const start = Date.now();
  $("send").classList.add("pending");
  if (mode === "draft") $("generate-draft").textContent = "Generating…";
  const timer = setInterval(() => {
    const progress = `Retrieving and drafting… ${Math.floor((Date.now() - start) / 1000)}s`;
    $("generation-status").textContent = progress;
    if (mode === "draft") $("draft-state").textContent = progress;
  }, 500);
  try {
    current = await api(`/api/reports/${reportId}/turn`, {
      method: "POST",
      body: pendingTurn,
    });
    pendingTurn = null;
    selectedMessage = null;
    if (mode === "interview") $("message").value = "";
    render();
    await refreshList();
    if (mode === "draft") tab("draft");
  } finally {
    clearInterval(timer);
    $("send").classList.remove("pending");
    $("generation-status").textContent =
      "Your interview stays with this report.";
    $("generate-draft").textContent = "Generate draft";
    $("draft-state").textContent = current.report.revision
      ? `Revision ${current.report.revision} · ${current.report.status === "reviewed" ? "Reviewed" : "Awaiting review"}`
      : "No draft yet";
  }
}
$("chat-tab").onclick = () => tab("chat");
$("draft-tab").onclick = () => tab("draft");
$("new-report").onclick = () => {
  $("new-title").value = "";
  $("create-dialog").showModal();
};
document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => $(b.dataset.close).close()));
$("create-form").onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    if (
      hasUnsavedEdits() &&
      !confirm(
        "Discard unsaved inputs and draft changes and create a new report?",
      )
    )
      return;
    current = await api("/api/reports", {
      method: "POST",
      body: { title: $("new-title").value },
    });
    selectedMessage = null;
    pendingTurn = null;
    clearReportInputs();
    localStorage.setItem("ic-patriot-report", current.report.id);
    $("create-dialog").close();
    render();
    await refreshList();
    tab("chat");
  });
};
$("chat-form").onsubmit = (e) => {
  e.preventDefault();
  const content = $("message").value.trim();
  if (content)
    task(async () => {
      if ($("draft-editor").value !== current.report.draft)
        throw new Error(
          "Save your draft correction before continuing the interview.",
        );
      await sendTurn("interview", content);
    });
};
$("message").onkeydown = (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("chat-form").requestSubmit();
  }
};
$("generate-draft").onclick = () =>
  task(async () => {
    if ($("draft-editor").value !== current.report.draft)
      throw new Error(
        "Save your corrections before generating a new revision.",
      );
    await sendTurn(
      "draft",
      "Generate an attributed report draft from this report’s interview. Identify missing details and unresolved questions.",
    );
  });
$("draft-editor").oninput = () => setBusy(busy);
$("save-draft").onclick = () =>
  openReview(
    "Save a correction",
    "Record why you changed this draft. Previous revisions remain available.",
    async (info) => {
      current = await api(`/api/reports/${current.report.id}/draft`, {
        method: "PATCH",
        body: {
          ...info,
          content: $("draft-editor").value,
          revision: current.report.revision,
        },
      });
      render();
      await refreshList();
    },
  );
$("review-draft").onclick = () =>
  openReview(
    "Mark draft reviewed",
    "This records review of the current draft revision. It does not approve a legal action.",
    async (info) => {
      current = await api(`/api/reports/${current.report.id}/review`, {
        method: "POST",
        body: { ...info, revision: current.report.revision },
      });
      render();
      await refreshList();
    },
  );
$("review-form").onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    const info = {
      reviewer: $("reviewer").value,
      note: $("review-note").value,
      confirm_shared: $("shared-confirm").checked,
    };
    await reviewAction(info);
    localStorage.setItem("ic-patriot-reviewer", info.reviewer);
    $("review-dialog").close();
  });
};
$("feedback-form").onsubmit = (e) => {
  e.preventDefault();
  task(async () => {
    if ($("draft-editor").value !== current.report.draft)
      throw new Error("Save your draft correction before submitting feedback.");
    current = await api(`/api/reports/${current.report.id}/feedback`, {
      method: "POST",
      body: {
        scope: $("feedback-scope").value,
        content: $("feedback-text").value,
        reason: $("feedback-reason").value,
      },
    });
    $("feedback-text").value = "";
    $("feedback-reason").value = "";
    renderFeedback();
  });
};
$("export").onclick = () =>
  task(async () => {
    if ($("draft-editor").value !== current.report.draft)
      throw new Error("Save your draft correction before exporting.");
    const data = await api(`/api/reports/${current.report.id}/export`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const link = node("a");
    link.href = url;
    link.download = `ic-patriot-${current.report.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
window.addEventListener("beforeunload", (e) => {
  if (busy || hasUnsavedEdits()) {
    e.preventDefault();
    e.returnValue = "";
  }
});
await task(async () => {
  const health = await api("/api/health");
  $("library-status").textContent =
    `${health.source_count.toLocaleString()} policy passages · ${health.retrieval}`;
  if (!health.configured)
    notice(
      "Groq is not configured. Add GROQ_API_KEY to the server’s ignored .env file and restart.",
    );
  await refreshList();
  const saved = localStorage.getItem("ic-patriot-report");
  if (reports.length)
    await load(reports.find((r) => r.id === saved)?.id ?? reports[0].id);
  else render();
});
