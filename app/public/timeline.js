import { requireAccount, authFetch } from "./auth-client.js";
const authenticatedUser = await requireAccount();
const $ = (id) => document.getElementById(id);
const make = (tag, text, className = "") => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
};
let reportId = "",
  data = { entries: [], versions: [] },
  editing = null,
  step = 0,
  busy = false;
let eventId = crypto.randomUUID(),
  baseline = "";
const fields = [
  "event-account",
  "date-precision",
  "event-date",
  "approximate",
  "event-records",
  "event-interpretation",
  "correction-note",
];
function snapshot() {
  return JSON.stringify(
    fields.map((id) =>
      $(id).type === "checkbox" ? $(id).checked : $(id).value,
    ),
  );
}
function dirty() {
  return snapshot() !== baseline;
}
function notice(text = "") {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}
async function api(path, method = "GET", body) {
  const response = await authFetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      result.error || "Request failed. Your text remains in the form.",
    );
  return result;
}
async function task(fn) {
  if (busy) return;
  busy = true;
  notice();
  document
    .querySelectorAll("button,input,textarea,select")
    .forEach((el) => (el.disabled = true));
  try {
    await fn();
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    document
      .querySelectorAll("button,input,textarea,select")
      .forEach((el) => (el.disabled = false));
    $("event-form")
      .querySelectorAll("button,input,textarea,select")
      .forEach((el) => (el.disabled = !reportId));
    $("export-timeline").disabled = !reportId;
    $("previous-step").disabled = !reportId || step === 0;
  }
}
function dateControls() {
  const precision = $("date-precision").value;
  $("date-fields").hidden = precision === "unknown";
  $("date-help").textContent = {
    day: "Use year-month-day, for example 2021-04-15.",
    month: "Use year-month, for example 2021-04.",
    year: "Use four digits, for example 2021.",
    unknown: "",
  }[precision];
  $("event-date").placeholder = {
    day: "YYYY-MM-DD",
    month: "YYYY-MM",
    year: "YYYY",
    unknown: "",
  }[precision];
  if (precision === "unknown") {
    $("event-date").value = "";
    $("approximate").checked = false;
  }
}
function entryInput() {
  return {
    event_id: eventId,
    date_precision: $("date-precision").value,
    event_date: $("event-date").value.trim(),
    approximate: $("approximate").checked,
    account: $("event-account").value.trim(),
    records: $("event-records").value.trim(),
    interpretation: $("event-interpretation").value.trim(),
    revision: editing?.revision,
    correction_note: $("correction-note").value.trim(),
  };
}
function dateLabel(entry) {
  return entry.date_precision === "unknown"
    ? "Date not yet known"
    : `${entry.approximate ? "Around " : ""}${entry.event_date} · ${{ day: "day recorded", month: "month only", year: "year only" }[entry.date_precision]}`;
}
function appendAccount(target, entry) {
  for (const [label, text] of [
    ["Reported event", entry.account],
    ["Source references", entry.records || "None added."],
    [
      "Analysis and unresolved questions",
      entry.interpretation || "None added.",
    ],
  ]) {
    target.append(make("h4", label), make("p", text));
  }
}
function showStep(next, focus = true) {
  step = next;
  document
    .querySelectorAll("[data-step]")
    .forEach((el) => (el.hidden = Number(el.dataset.step) !== step));
  $("step-progress").textContent = `Step ${step + 1} of 5`;
  $("previous-step").disabled = step === 0 || !reportId;
  $("next-step").hidden = step === 4;
  $("save-event").hidden = step !== 4;
  $("next-step").textContent =
    step === 2 || step === 3 ? "Continue / skip" : "Continue";
  if (step === 4) {
    const entry = entryInput();
    $("event-preview").replaceChildren(make("strong", dateLabel(entry)));
    appendAccount($("event-preview"), entry);
  }
  if (focus) document.querySelector(`[data-step="${step}"] h3`).focus();
}
function reset(entry = null) {
  editing = entry;
  eventId = entry?.event_id ?? crypto.randomUUID();
  $("event-account").value = entry?.account ?? "";
  $("date-precision").value = entry?.date_precision ?? "unknown";
  $("event-date").value = entry?.event_date ?? "";
  $("approximate").checked = Boolean(entry?.approximate);
  $("event-records").value = entry?.records ?? "";
  $("event-interpretation").value = entry?.interpretation ?? "";
  $("correction-note").value = "";
  $("correction-fields").hidden = !entry;
  $("editor-title").textContent = entry
    ? `Correct entry · version ${entry.revision}`
    : "Add an event";
  $("save-status").textContent = entry
    ? "Correction not saved yet"
    : "Not saved yet";
  dateControls();
  baseline = snapshot();
  showStep(0, false);
}
function render() {
  $("entry-count").textContent = data.entries.length;
  $("timeline-entries").replaceChildren();
  if (!data.entries.length)
    $("timeline-entries").append(
      make(
        "p",
        reportId
          ? "Your saved events will appear here. You can add them in any order."
          : "Create or choose a report to start your timeline.",
        "timeline-help",
      ),
    );
  for (const entry of data.entries) {
    const card = make("article", "", "timeline-entry");
    card.append(make("h3", dateLabel(entry)));
    appendAccount(card, entry);
    card.append(
      make(
        "small",
        `Reported statement · version ${entry.revision} · saved ${new Date(entry.saved_at).toLocaleString()}`,
      ),
    );
    const edit = make("button", "Correct this entry", "secondary");
    edit.type = "button";
    edit.onclick = () => {
      if (
        dirty() &&
        !confirm("Discard the unsaved form before opening this entry?")
      )
        return;
      reset(entry);
      showStep(0);
    };
    card.append(edit);
    const versions = data.versions.filter((v) => v.event_id === entry.event_id);
    const history = make("details", "");
    history.append(
      make(
        "summary",
        `Saved history · ${versions.length} version${versions.length === 1 ? "" : "s"}`,
      ),
    );
    for (const version of versions) {
      const item = make("div", "", "timeline-version");
      item.append(
        make("strong", `Version ${version.revision} · ${dateLabel(version)}`),
      );
      appendAccount(item, version);
      item.append(
        make(
          "small",
          `${version.saved_at}\n${version.correction_note || "Original entry"}`,
        ),
      );
      history.append(item);
    }
    card.append(history);
    $("timeline-entries").append(card);
  }
}
async function load(nextId) {
  const next = await api(`/api/reports/${nextId}/timeline`);
  reportId = nextId;
  data = next;
  $("timeline-report").value = reportId;
  localStorage.setItem("ic-patriot-report", reportId);
  reset();
  render();
}
async function reportList(preferred) {
  const { reports } = await api("/api/reports");
  $("timeline-report").replaceChildren();
  for (const report of reports) {
    const option = make("option", report.title);
    option.value = report.id;
    $("timeline-report").append(option);
  }
  const selected =
    reports.find((report) => report.id === preferred) ?? reports[0];
  if (selected) await load(selected.id);
  else {
    const option = make("option", "No reports yet");
    option.value = "";
    $("timeline-report").append(option);
    render();
  }
}
$("timeline-report").onchange = () => {
  const nextId = $("timeline-report").value;
  $("timeline-report").value = reportId;
  if (dirty() && !confirm("Discard the unsaved form before switching reports?"))
    return;
  task(() => load(nextId));
};
$("date-precision").onchange = dateControls;
$("next-step").onclick = () => {
  notice();
  if (step === 0 && !$("event-account").value.trim()) {
    notice("Write a short note about this event before continuing.");
    $("event-account").focus();
    return;
  }
  showStep(Math.min(4, step + 1));
};
$("previous-step").onclick = () => showStep(Math.max(0, step - 1));
$("cancel-entry").onclick = () => {
  if (
    !dirty() ||
    confirm(
      "Discard the unsaved form? Saved entries and earlier versions will remain.",
    )
  )
    reset();
};
$("event-form").oninput = () => {
  $("save-status").textContent = dirty() ? "Unsaved changes" : "Not saved yet";
};
$("event-form").onsubmit = (event) => {
  event.preventDefault();
  if (step !== 4) {
    $("next-step").click();
    return;
  }
  const input = entryInput();
  if (!input.account || (editing && !input.correction_note)) {
    notice(
      "Add your account and, when correcting an entry, a correction reason.",
    );
    return;
  }
  task(async () => {
    data = await api(
      `/api/reports/${reportId}/timeline${editing ? "/" + editing.event_id : ""}`,
      editing ? "PATCH" : "POST",
      input,
    );
    reset();
    render();
    $("save-status").textContent = "Saved. Add another whenever you’re ready.";
  });
};
$("new-timeline").onclick = () => {
  $("timeline-title-input").value = "";
  $("timeline-create-dialog").showModal();
};
$("close-create").onclick = () => $("timeline-create-dialog").close();
$("timeline-create-form").onsubmit = (event) => {
  event.preventDefault();
  if (dirty() && !confirm("Discard the unsaved form before creating a record?"))
    return;
  task(async () => {
    const result = await api("/api/reports", "POST", {
      title: $("timeline-title-input").value,
    });
    await reportList(result.report.id);
    $("timeline-create-dialog").close();
  });
};
$("export-timeline").onclick = () =>
  task(async () => {
    if (dirty())
      throw new Error("Save or clear your unsaved form before exporting.");
    const latest = await api(`/api/reports/${reportId}/timeline`);
    const title = $("timeline-report").selectedOptions[0].textContent;
    const lines = [
      title,
      "REPORT CHRONOLOGY — DRAFT FOR REVIEW",
      "Statements are supplied by the reporting person. Source references and analysis require review; inclusion does not establish independent verification.",
      "Partial dates do not establish an exact sequence. Unknown dates appear last.",
      `Exported: ${new Date().toISOString()}`,
      "",
    ];
    for (const entry of latest.entries) {
      lines.push(
        dateLabel(entry),
        `Entry ${entry.event_id} · version ${entry.revision}`,
        "Reported event:",
        entry.account,
        "Source references:",
        entry.records || "None added.",
        "Analysis and unresolved questions:",
        entry.interpretation || "None added.",
        `Saved: ${entry.saved_at}`,
        "",
      );
    }
    lines.push(
      "This text export contains the latest entry versions. The report workspace’s JSON export includes the saved version history.",
    );
    const url = URL.createObjectURL(
      new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
    );
    const link = make("a", "");
    link.href = url;
    link.download = `report-chronology-${reportId}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    data = latest;
    render();
  });
function readingMode(enabled) {
  document.body.classList.toggle("larger-text", enabled);
  $("reading-toggle").setAttribute("aria-pressed", String(enabled));
}
$("reading-toggle").onclick = () => {
  const enabled = $("reading-toggle").getAttribute("aria-pressed") !== "true";
  readingMode(enabled);
  localStorage.setItem("ic-patriot-large-text", String(enabled));
};
window.addEventListener("beforeunload", (event) => {
  if (busy || dirty()) {
    event.preventDefault();
    event.returnValue = "";
  }
});
reset();
readingMode(localStorage.getItem("ic-patriot-large-text") === "true");
await task(() => reportList(localStorage.getItem("ic-patriot-report")));
