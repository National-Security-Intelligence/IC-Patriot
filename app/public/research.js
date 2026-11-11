import { requireAccount, authFetch } from "./auth-client.js";
const authenticatedUser = await requireAccount();
const $ = (id) => document.getElementById(id);
const el = (tag, text) => {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
};
let result = null,
  busy = false;
async function api(path, body) {
  const r = await authFetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "Request failed.");
  return d;
}
function error(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function setBusy(value) {
  busy = value;
  for (const id of ["run-research", "research-export", "propose-research"])
    $(id).disabled =
      value || (id === "propose-research" && !$("target-report").value);
}
function render() {
  $("research-warning").textContent = result.warning ?? "";
  $("research-result").hidden = false;
  $("research-summary").textContent = result.summary;
  $("research-limitations").textContent = result.limitations;
  $("research-questions").replaceChildren(
    ...result.questions.map((q) => el("li", q.replace(/^\d+[.)]\s*/, ""))),
  );
  $("research-sources").replaceChildren();
  for (const s of result.sources) {
    const d = el("details", "");
    d.className = "source-card";
    d.append(el("summary", `${s.title} · ${s.retrieval}`));
    const content = el("div", s.text);
    content.className = "source-body";
    if (s.url) {
      const a = el("a", "Open source ↗");
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      content.append(a);
    }
    content.append(
      el(
        "small",
        `${s.location ?? ""}\n${s.retrieved_at ?? ""}\n${s.sha256 ? "SHA-256: " + s.sha256 : ""}`,
      ),
    );
    d.append(content);
    $("research-sources").append(d);
  }
}
$("research-form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return;
  error("");
  setBusy(true);
  result = null;
  $("research-result").hidden = true;
  $("research-sources").replaceChildren();
  $("research-status").textContent =
    "Checking official sources and generating a research note…";
  try {
    result = await api("/api/research", { topic: $("research-topic").value });
    render();
    $("research-status").textContent =
      `Completed in ${(result.elapsed_ms / 1000).toFixed(1)} seconds · ${result.warning ? "dated snapshot" : "live official page"} · awaiting review`;
  } catch (e) {
    error(e.message);
    $("research-status").textContent = "Research did not complete.";
  } finally {
    setBusy(false);
  }
};
$("research-export").onclick = () => {
  if (!result) return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
  );
  const a = el("a", "");
  a.href = url;
  a.download = `ic-patriot-research-${result.topic}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("propose-research").onclick = async () => {
  if (!result || busy) return;
  error("");
  setBusy(true);
  try {
    const content = result.questions.join("\n");
    if (content.length > 2000)
      throw new Error(
        "These questions exceed the feedback limit. Export the research and propose a shorter selection in the report workspace.",
      );
    await api(`/api/reports/${$("target-report").value}/feedback`, {
      scope: "report",
      content,
      reason: `Unreviewed research proposal: ${result.topic}. Sources: ${result.sources.map((s) => `${s.id}: ${s.url ?? s.title}; ${s.retrieved_at ?? s.location}; ${s.sha256 ?? "curated summary"}`).join(" | ")}`,
    });
    $("research-status").textContent =
      "Proposal added to the selected report’s pending feedback queue. Open the report to review it.";
  } catch (e) {
    error(e.message);
  } finally {
    setBusy(false);
  }
};
try {
  const [catalog, reports] = await Promise.all([
    api("/api/research"),
    api("/api/reports"),
  ]);
  for (const t of catalog.topics) {
    const o = el("option", t.title);
    o.value = t.id;
    $("research-topic").append(o);
  }
  for (const r of reports.reports) {
    const o = el("option", r.title);
    o.value = r.id;
    $("target-report").append(o);
  }
  if (!reports.reports.length) {
    const o = el("option", "Create a report in the workspace first");
    o.value = "";
    $("target-report").append(o);
  }
} catch (e) {
  error(e.message);
  $("run-research").disabled = true;
}
