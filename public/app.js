const state = {
  data: null
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function titleCase(value) {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDateTime(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: state.data?.practice?.time_zone || "America/Phoenix",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function lineBreaks(value) {
  return escapeHtml(value).replace(/\n/g, "<br>");
}

function existingRequestContent(request) {
  return request.message_content || request.request || request.transcript_summary || "";
}

function existingRequestSummary(request, task) {
  const message = existingRequestContent(request);
  const parts = [
    message ? `<div class="message-body">${lineBreaks(message)}</div>` : `<div class="message-body muted">No message content captured.</div>`,
    request.transcript_summary && request.transcript_summary !== message
      ? `<small>Summary: ${lineBreaks(request.transcript_summary)}</small>`
      : "",
    task?.detail ? `<small>Task detail: ${lineBreaks(task.detail)}</small>` : ""
  ].filter(Boolean);
  return parts.join("");
}

function badge(value) {
  const normalized = String(value || "unknown").toLowerCase();
  let kind = "neutral";
  if (normalized.includes("accepted") || normalized === "open" || normalized === "ready_to_schedule") kind = "accepted";
  if (normalized.includes("maybe") || normalized.includes("review") || normalized.includes("requested")) kind = "maybe";
  if (normalized.includes("not") || normalized.includes("emergency")) kind = normalized.includes("emergency") ? "emergency" : "not";
  if (normalized.includes("unknown")) kind = "unknown";
  return `<span class="badge ${kind}">${titleCase(value)}</span>`;
}

function formatProviderCalendar(provider) {
  const effectiveCalendar = provider.effective_calendar_id || provider.calendar_id || "";
  const sourceLabel = provider.calendar_mode === "shared_master_calendar" ? "Master calendar" : "Provider calendar";
  const providerPlaceholder =
    provider.calendar_id && provider.calendar_id !== effectiveCalendar
      ? `<br><small>Provider placeholder: ${escapeHtml(provider.calendar_id)}</small>`
      : "";

  if (!effectiveCalendar) return `<span class="muted">No calendar configured</span>`;
  return `<span class="queue-pill">${sourceLabel}</span><br><small>${escapeHtml(effectiveCalendar)}</small>${providerPlaceholder}`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Request failed: ${response.status}`);
  }

  if (response.status === 204) return null;
  return response.json();
}

function formToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.add("hidden"), 3200);
}

async function loadData() {
  state.data = await api("/api/bootstrap");
  renderAll();
}

function renderAll() {
  renderPracticeHeader();
  renderAvailabilityBadge();
  renderQueueSummary();
  renderPayerRules();
  renderProviders();
  renderWorkQueue();
  renderAgentTools();
}

function renderPracticeHeader() {
  const practice = state.data.practice;
  if (!practice) return;
  const location = practice.locations?.find((item) => item.type === "office");
  $("#practiceSubtitle").textContent = [location?.city && `${location.city}, ${location.state}`, practice.phone]
    .filter(Boolean)
    .join(" | ");
}

function renderAvailabilityBadge() {
  const source = state.data.availabilitySource || "demo_slots";
  $("#availabilityBadge").textContent =
    source === "google_calendar"
      ? "Calendar Connected"
      : source === "demo_slots_missing_google_credentials"
        ? "Calendar Fallback"
        : "Local Availability";
  $("#availabilityBadge").className = source === "google_calendar" ? "badge accepted" : "badge neutral";
}

function renderQueueSummary() {
  const leads = state.data.leads || [];
  const existing = state.data.existingPatientRequests || [];
  const tasks = state.data.staffTasks || [];
  const insuranceTasks = tasks.filter((task) =>
    ["benefits_check", "insurance_review", "self_pay_callback"].includes(task.task_type)
  );

  $("#newPatientCount").textContent = leads.filter((lead) => lead.appointment_status !== "done").length;
  $("#existingPatientCount").textContent = existing.filter((request) => request.status !== "done").length;
  $("#openTaskCount").textContent = tasks.filter((task) => task.status !== "done").length;
  $("#insuranceReviewCount").textContent = insuranceTasks.filter((task) => task.status !== "done").length;
}

function renderPayerRules() {
  const rules = state.data.payerRules;
  $("#payerRulesTable").innerHTML = table(
    ["Insurance", "Plan", "Status", "Aliases", "Notes", ""],
    rules.map((rule) => [
      rule.payer_name,
      titleCase(rule.plan_type),
      badge(rule.status),
      (rule.aliases || []).join(", "),
      rule.notes || "",
      `<button class="ghost" data-delete-payer="${rule.id}" type="button">Delete</button>`
    ])
  );
}

function renderProviders() {
  const providers = state.data.providers;

  $("#providersTable").innerHTML = table(
    ["Provider", "Services", "Licensed States", "AI Intake", "Calendar"],
    providers.map((provider) => [
      `<strong>${provider.name}</strong><br><small>${escapeHtml(provider.profession || titleCase(provider.gender_label))}</small>`,
      provider.services.map(titleCase).join(", "),
      provider.states_licensed.join(", "),
      provider.accepts_new_clients && provider.new_client_slots_available
        ? `${badge("available")}<br><small>Can receive AI-screened leads</small>`
        : `${badge("staff_review")}<br><small>Staff routes manually</small>`,
      formatProviderCalendar(provider)
    ])
  );
}

function renderWorkQueue() {
  $("#leadsTable").innerHTML = table(
    ["Created", "Contact", "Need", "Insurance", "Staff Action"],
    state.data.leads.map((lead) => {
      const task = state.data.staffTasks.find((item) => item.lead_id === lead.id);
      const requestParts = [
        titleCase(lead.requested_action || lead.requested_service || ""),
        lead.state ? `State: ${lead.state}` : "",
        lead.scheduling_notes || ""
      ].filter(Boolean);
      return [
        formatDateTime(lead.created_at),
        `<div class="contact-stack"><strong>${escapeHtml(lead.name)}</strong><small>${escapeHtml(lead.phone || "")}</small><small>${escapeHtml(lead.email || "")}</small></div>`,
        `<div class="request-stack">${requestParts.map((part, index) => (index === 0 ? `<strong>${escapeHtml(part)}</strong>` : `<small>${escapeHtml(part)}</small>`)).join("")}</div>`,
        `<strong>${escapeHtml(lead.insurance_name)}</strong><br><small>${titleCase(lead.plan_type)}</small><br>${badge(lead.screening_status)}`,
        `<div class="action-stack"><strong>${escapeHtml(task?.title || "Staff follow-up")}</strong><small>${escapeHtml(task?.detail || "Review and contact patient.")}</small>${badge(task?.status || lead.appointment_status || "open")}</div>`
      ];
    })
  );

  $("#existingPatientsTable").innerHTML = table(
    ["Created", "Patient", "Provider", "Message / Request", "Status"],
    (state.data.existingPatientRequests || []).map((request) => {
      const task = state.data.staffTasks.find((item) => item.id === request.task_id);
      return [
        formatDateTime(request.created_at),
        `<div class="contact-stack"><strong>${escapeHtml(request.patient_name || "Unknown caller")}</strong><small>${escapeHtml(request.phone || "")}</small><small>${escapeHtml(request.email || "")}</small></div>`,
        `<strong>${escapeHtml(request.provider_name || "Not provided")}</strong>`,
        existingRequestSummary(request, task),
        `${badge(task?.status || request.status || "open")}<br><span class="queue-pill">${titleCase(request.queue || "front_desk")}</span>`
      ];
    })
  );

  $("#tasksTable").innerHTML = table(
    ["Created", "Task", "Queue", "Status", ""],
    state.data.staffTasks.map((task) => [
      formatDateTime(task.created_at),
      `<div class="task-card"><strong>${escapeHtml(task.title)}</strong><small>${lineBreaks(task.detail || "")}</small></div>`,
      `<span class="queue-pill">${titleCase(task.queue || "front_desk")}</span>`,
      badge(task.status || "open"),
      task.status === "done"
        ? ""
        : `<button class="ghost" data-complete-task="${task.id}" type="button">Done</button>`
    ])
  );
}

function renderAgentTools() {
  $("#toolList").textContent = [
    `Availability source: ${state.data.availabilitySource || "demo_slots"}`,
    "",
    "POST /api/voice-tools/lookup_current_client",
    "POST /api/voice-tools/route_current_client_voicemail",
    "POST /api/voice-tools/check_payer_rule",
    "POST /api/voice-tools/find_matching_providers",
    "POST /api/voice-tools/screen_new_client_for_followup",
    "Phone agent does not book or verify appointments.",
    "Staff dashboard intake endpoints remain manual staff tools.",
    "POST /api/admin/clear-workbench-data"
  ].join("\n");

  $("#promptPreview").textContent = [
    "You are the virtual intake assistant for a psychiatric practice.",
    "",
    "1. Determine whether the caller is a current client or new client.",
    "2. Existing patients must be routed to their own queue; do not complete new-client intake.",
    "3. New clients may be screened using the practice payer rules table.",
    "4. Do not verify benefits, active coverage, deductible, copay, authorization, or network status.",
    "5. Only say an insurance is generally accepted when check_payer_rule returns ACCEPTED.",
    "6. Never invent accepted insurance plans.",
    "7. Do not offer, book, hold, confirm, or verify appointment times by phone.",
    "8. Create staff follow-up tasks for scheduling and appointment questions.",
    "9. Do not provide medical advice, diagnosis, or treatment recommendations.",
    "10. Escalate emergencies, suicidal intent, homicidal intent, or inability to stay safe."
  ].join("\n");
}

function table(headers, rows) {
  if (!rows.length) return `<div class="empty-state">Nothing here yet.</div>`;
  return `
    <div class="table-scroll">
      <table>
        <thead>
          <tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderScreeningResult(result) {
  const outcomeClass = result.screening.status.toLowerCase();

  const matchingProviders = result.matchingProviders || [];
  const providerRows = matchingProviders.length
    ? matchingProviders.map((provider) => `<li>${escapeHtml(provider.name)}</li>`).join("")
    : "<li>No matching provider available from the current rules.</li>";

  $("#screeningContent").innerHTML = `
    <div class="outcome">
      <div class="callout ${outcomeClass}">
        <h3>${badge(result.screening.status)}</h3>
        <p>${result.screening.message}</p>
      </div>
      <div class="callout">
        <h3>Provider Coverage</h3>
        <ul>${providerRows}</ul>
      </div>
      <div class="callout">
        <h3>Staff Follow-Up</h3>
        <p>${escapeHtml(result.task?.title || "Follow-up task created.")}</p>
        <p>${escapeHtml(result.task?.detail || "Staff will review and contact the patient.")}</p>
      </div>
    </div>
  `;
}

function renderCurrentClientResult(result) {
  const className = result.escalation_message ? "emergency" : result.found ? "accepted" : "maybe";
  $("#currentClientContent").innerHTML = `
    <div class="outcome">
      <div class="callout ${className}">
        <h3>${result.found ? "Client Found" : "Staff Callback"}</h3>
        <p>${result.escalation_message || (result.found ? `Routed to ${result.provider?.name || "provider queue"}.` : "No exact match. Routed to the front desk.")}</p>
      </div>
      <div class="callout">
        <h3>Existing Patient Bin</h3>
        <p>${result.existingPatientRequest?.patient_name || "Existing patient"}: ${result.existingPatientRequest?.request || ""}</p>
      </div>
      <div class="callout">
        <h3>Task</h3>
        <p>${result.task.title}: ${result.task.detail}</p>
      </div>
    </div>
  `;
}

function bindEvents() {
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".tab").forEach((item) => item.classList.remove("active"));
      $$(".panel").forEach((item) => item.classList.remove("active"));
      tab.classList.add("active");
      $(`#${tab.dataset.tab}`).classList.add("active");
    });
  });

  $$(".segment").forEach((segment) => {
    segment.addEventListener("click", () => {
      $$(".segment").forEach((item) => item.classList.remove("active"));
      segment.classList.add("active");
      $("#newClientFlow").classList.toggle("hidden", segment.dataset.flow !== "newClient");
      $("#currentClientFlow").classList.toggle("hidden", segment.dataset.flow !== "currentClient");
    });
  });

  $("#newClientForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = await api("/api/intake/new-client/screen", {
      method: "POST",
      body: JSON.stringify(formToObject(event.currentTarget))
    });
    renderScreeningResult(result);
    await loadData();
    toast("Screening saved.");
  });

  $("#currentClientForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = await api("/api/current-client/route", {
      method: "POST",
      body: JSON.stringify(formToObject(event.currentTarget))
    });
    renderCurrentClientResult(result);
    await loadData();
    toast("Message routed.");
  });

  $("#payerRuleForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    await api("/api/payer-rules", {
      method: "POST",
      body: JSON.stringify(formToObject(event.currentTarget))
    });
    event.currentTarget.reset();
    await loadData();
    toast("Payer rule added.");
  });

  $("#clearAllBtn").addEventListener("click", async () => {
    const confirmed = window.confirm(
      "Clear all workbench queues? This removes leads, existing-patient requests, messages, and staff tasks. Provider and payer rules will stay in place."
    );
    if (!confirmed) return;

    await api("/api/admin/clear-workbench-data", { method: "POST", body: "{}" });
    $("#screeningContent").innerHTML = `<div class="empty-state">No active intake.</div>`;
    $("#currentClientContent").innerHTML = `<div class="empty-state">No current-client message routed.</div>`;
    await loadData();
    toast("Workbench queues cleared.");
  });

  document.body.addEventListener("click", async (event) => {
    const deletePayer = event.target.closest("[data-delete-payer]");
    if (deletePayer) {
      await api(`/api/payer-rules/${deletePayer.dataset.deletePayer}`, { method: "DELETE" });
      await loadData();
      toast("Payer rule deleted.");
      return;
    }

    const completeTask = event.target.closest("[data-complete-task]");
    if (completeTask) {
      await api(`/api/tasks/${completeTask.dataset.completeTask}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "done" })
      });
      await loadData();
      toast("Task completed.");
      return;
    }
  });
}

async function checkHealth() {
  try {
    await api("/api/health");
    $("#healthBadge").textContent = "Running";
    $("#healthBadge").className = "badge accepted";
  } catch (error) {
    $("#healthBadge").textContent = "Offline";
    $("#healthBadge").className = "badge not";
  }
}

async function init() {
  bindEvents();
  await checkHealth();
  await loadData();
}

init().catch((error) => {
  console.error(error);
  toast(error.message);
});
