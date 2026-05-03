require("dotenv").config();

const crypto = require("crypto");
const express = require("express");
const http = require("http");
const path = require("path");
const { DataStore } = require("./dataStore");
const {
  detectUrgency,
  findMatchingProviders,
  lookupCurrentClient,
  screenInsurance
} = require("./agentLogic");
const { normalizeSpokenEmail } = require("./contactNormalizer");
const { findProviderByName } = require("./providerMatcher");
const {
  calendarIdForProvider,
  getAvailabilityMode,
  getIntakeSlotsForProviders,
  resolveSlotById,
  verifyGoogleSlotStillFree
} = require("./calendarService");
const { attachTwilioDeepgramBridge } = require("./twilioDeepgramBridge");
const { executeVoiceTool } = require("./voiceToolExecutor");

const app = express();
const store = new DataStore();
const port = Number(process.env.PORT || 5174);
const defaultPracticeName = "Practice Intake Agent";

app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));
app.use(requireDashboardAuth);
app.use(express.static(path.join(process.cwd(), "public")));

function dashboardAuthEnabled() {
  return Boolean(process.env.DASHBOARD_USERNAME && process.env.DASHBOARD_PASSWORD);
}

function configuredPracticeName() {
  return process.env.PRACTICE_NAME || store.read().practice?.name || defaultPracticeName;
}

function isPublicRoute(req) {
  return req.path === "/api/health" || req.path.startsWith("/twilio/");
}

function timingSafeTextEqual(actual, expected) {
  const actualHash = crypto.createHash("sha256").update(String(actual || "")).digest();
  const expectedHash = crypto.createHash("sha256").update(String(expected || "")).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function parseBasicAuth(header) {
  if (!header || !header.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const separatorIndex = decoded.indexOf(":");
  if (separatorIndex < 0) return null;
  return {
    username: decoded.slice(0, separatorIndex),
    password: decoded.slice(separatorIndex + 1)
  };
}

function requireDashboardAuth(req, res, next) {
  if (!dashboardAuthEnabled() || isPublicRoute(req)) {
    next();
    return;
  }

  const credentials = parseBasicAuth(req.get("authorization"));
  const valid =
    credentials &&
    timingSafeTextEqual(credentials.username, process.env.DASHBOARD_USERNAME) &&
    timingSafeTextEqual(credentials.password, process.env.DASHBOARD_PASSWORD);

  if (valid) {
    next();
    return;
  }

  res.set("WWW-Authenticate", `Basic realm="${configuredPracticeName()} Staff Dashboard", charset="UTF-8"`);
  res.status(401).send("Authentication required.");
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
}

function displaySlot(slot, providers) {
  const provider = providers.find((item) => item.id === slot.provider_id);
  return {
    ...slot,
    provider_name: provider?.name || "Unknown provider"
  };
}

function displayProvider(provider) {
  const effectiveCalendarId = calendarIdForProvider(provider);
  return {
    ...provider,
    effective_calendar_id: effectiveCalendarId || "",
    calendar_mode:
      process.env.GOOGLE_SHARED_CALENDAR_ID && effectiveCalendarId === process.env.GOOGLE_SHARED_CALENDAR_ID
        ? "shared_master_calendar"
        : "provider_calendar"
  };
}

function createStaffTask(data, task) {
  const { due_at, ...taskFields } = task;
  const created = {
    id: makeId("task"),
    status: "open",
    created_at: new Date().toISOString(),
    ...taskFields
  };
  data.staffTasks.push(created);
  return created;
}

function publicData(data) {
  return {
    availabilitySource: getAvailabilityMode(),
    practice: data.practice || null,
    payerRules: data.payerRules,
    providers: data.providers.map(displayProvider),
    providerPayerRules: data.providerPayerRules,
    currentClients: data.currentClients,
    slots: data.slots.map((slot) => displaySlot(slot, data.providers)),
    leads: data.leads,
    existingPatientRequests: data.existingPatientRequests || [],
    appointments: data.appointments,
    staffTasks: data.staffTasks,
    messages: data.messages
  };
}

function escapeXml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const proto = req.get("x-forwarded-proto") || req.protocol || "http";
  return `${proto}://${req.get("host")}`;
}

function buildTwilioMediaUrl(req) {
  const base = getPublicBaseUrl(req);
  const wsBase = base.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
  return `${wsBase}/twilio/media`;
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "practice-intake-agent", time: new Date().toISOString() });
});

app.get("/api/twilio/config", (req, res) => {
  res.json({
    webhook_url: `${getPublicBaseUrl(req)}/twilio/voice`,
    websocket_url: buildTwilioMediaUrl(req),
    deepgram_configured: Boolean(process.env.DEEPGRAM_API_KEY),
    public_base_url: process.env.PUBLIC_BASE_URL || null
  });
});

app.post("/twilio/voice", (req, res) => {
  const mediaUrl = buildTwilioMediaUrl(req);
  const streamStatusUrl = `${getPublicBaseUrl(req)}/twilio/stream-status`;
  const callSid = req.body?.CallSid || "";
  const streamName = `intake-agent-${callSid || Date.now()}`;

  if (!process.env.DEEPGRAM_API_KEY) {
    res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="alice">The intake assistant is not fully configured yet. Please call the office directly.</Say>
</Response>`);
    return;
  }

  res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${escapeXml(mediaUrl)}" name="${escapeXml(streamName)}" statusCallback="${escapeXml(streamStatusUrl)}" statusCallbackMethod="POST">
      <Parameter name="callSid" value="${escapeXml(callSid)}"/>
      <Parameter name="practice" value="${escapeXml(configuredPracticeName())}"/>
    </Stream>
  </Connect>
  <Hangup/>
</Response>`);
});

app.get("/twilio/voice", (req, res) => {
  res.type("text/plain").send("Use POST /twilio/voice as the Twilio Voice webhook.");
});

app.post("/twilio/status", (req, res) => {
  console.log("Twilio status callback:", {
    callSid: req.body?.CallSid,
    callStatus: req.body?.CallStatus,
    timestamp: new Date().toISOString()
  });
  res.status(204).end();
});

app.post("/twilio/stream-status", (req, res) => {
  console.log("Twilio stream status callback:", {
    callSid: req.body?.CallSid,
    streamSid: req.body?.StreamSid,
    streamName: req.body?.StreamName,
    streamEvent: req.body?.StreamEvent,
    streamError: req.body?.StreamError,
    timestamp: req.body?.Timestamp || new Date().toISOString()
  });
  res.status(204).end();
});

app.get("/api/bootstrap", (req, res) => {
  res.json(publicData(store.read()));
});

app.post("/api/admin/reset-demo-data", (req, res) => {
  res.json(publicData(store.reset()));
});

app.post("/api/admin/clear-workbench-data", (req, res) => {
  const cleared = store.update((data) => {
    data.leads = [];
    data.existingPatientRequests = [];
    data.appointments = [];
    data.staffTasks = [];
    data.messages = [];
    return data;
  });
  res.json(publicData(cleared));
});

app.get("/api/payer-rules", (req, res) => {
  res.json(store.read().payerRules);
});

app.post("/api/payer-rules", (req, res) => {
  const created = store.update((data) => {
    const rule = {
      id: makeId("payer"),
      payer_name: String(req.body.payer_name || "").trim(),
      aliases: Array.isArray(req.body.aliases)
        ? req.body.aliases
        : String(req.body.aliases || "")
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
      plan_type: req.body.plan_type || "unknown",
      state: req.body.state || "AZ",
      status: req.body.status || "staff_review",
      notes: req.body.notes || "",
      active: req.body.active !== false
    };
    data.payerRules.push(rule);
    return rule;
  });
  res.status(201).json(created);
});

app.patch("/api/payer-rules/:id", (req, res) => {
  const updated = store.update((data) => {
    const rule = data.payerRules.find((item) => item.id === req.params.id);
    if (!rule) return null;
    Object.assign(rule, {
      ...req.body,
      aliases: Array.isArray(req.body.aliases)
        ? req.body.aliases
        : req.body.aliases === undefined
          ? rule.aliases
          : String(req.body.aliases)
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean)
    });
    return rule;
  });

  if (!updated) return res.status(404).json({ error: "Payer rule not found" });
  res.json(updated);
});

app.delete("/api/payer-rules/:id", (req, res) => {
  const removed = store.update((data) => {
    const before = data.payerRules.length;
    data.payerRules = data.payerRules.filter((item) => item.id !== req.params.id);
    return before !== data.payerRules.length;
  });

  if (!removed) return res.status(404).json({ error: "Payer rule not found" });
  res.status(204).end();
});

app.get("/api/providers", (req, res) => {
  res.json(store.read().providers);
});

app.get("/api/leads", (req, res) => {
  res.json(store.read().leads);
});

app.get("/api/tasks", (req, res) => {
  res.json(store.read().staffTasks);
});

app.patch("/api/tasks/:id", (req, res) => {
  const task = store.update((data) => {
    const found = data.staffTasks.find((item) => item.id === req.params.id);
    if (!found) return null;
    Object.assign(found, req.body, { updated_at: new Date().toISOString() });
    const existingPatientRequest = data.existingPatientRequests?.find((item) => item.task_id === found.id);
    if (existingPatientRequest && req.body.status) {
      existingPatientRequest.status = req.body.status;
      existingPatientRequest.updated_at = new Date().toISOString();
    }
    return found;
  });

  if (!task) return res.status(404).json({ error: "Task not found" });
  res.json(task);
});

app.post("/api/voice-tools/check_payer_rule", (req, res) => {
  const data = store.read();
  res.json(screenInsurance(req.body, data.payerRules));
});

app.post("/api/voice-tools/find_matching_providers", (req, res) => {
  const data = store.read();
  const providers = findMatchingProviders(req.body, data.providers, data.providerPayerRules);
  res.json(providers);
});

app.post("/api/voice-tools/lookup_current_client", (req, res) => {
  const data = store.read();
  const client = lookupCurrentClient(req.body, data.currentClients);
  res.json({ found: Boolean(client), client });
});

app.post("/api/voice-tools/route_current_client_voicemail", (req, res) => {
  const result = routeCurrentClient(req.body);
  res.status(result.statusCode).json(result.body);
});

app.post("/api/voice-tools/screen_new_client_for_followup", async (req, res, next) => {
  try {
    res.status(201).json(await executeVoiceTool("screen_new_client_for_followup", req.body));
  } catch (error) {
    next(error);
  }
});

app.post("/api/intake/new-client/screen", async (req, res, next) => {
  try {
    const snapshot = store.read();
    const screening = screenInsurance(
      {
        insurance_name: req.body.insurance_name,
        plan_type: req.body.plan_type,
        state: req.body.state || "AZ"
      },
      snapshot.payerRules
    );

    const matchingProviders = findMatchingProviders(
      {
        service_requested: req.body.requested_service || "psychiatric_evaluation_new_client",
        payer_status: screening.status,
        payer_rule_id: screening.payer_rule_id,
        provider_gender_preference: "no_preference",
        state: req.body.state || "AZ"
      },
      snapshot.providers,
      snapshot.providerPayerRules
    );

    const result = store.update((data) => {
    const email = normalizeSpokenEmail(req.body.email);
    const lead = {
      id: makeId("lead"),
      name: req.body.name || "Unknown caller",
      dob: "",
      phone: req.body.phone || "",
      email,
      insurance_name: req.body.insurance_name || "",
      plan_type: req.body.plan_type || "unknown",
      state: req.body.state || "AZ",
      provider_preference: "no_preference",
      requested_service: req.body.requested_service || "psychiatric_evaluation_new_client",
      preferred_times: "",
      screening_status: screening.status,
      appointment_status: screening.allow_scheduling ? "ready_to_schedule" : "staff_review",
      benefits_check_needed: screening.status === "ACCEPTED" && req.body.plan_type !== "self_pay",
      simplepractice_status: "not_sent",
      call_summary: req.body.call_summary || "",
      created_at: new Date().toISOString()
    };

    data.leads.push(lead);

    const task = createStaffTask(data, {
      lead_id: lead.id,
      task_type: screening.task_type,
      title:
        screening.task_type === "benefits_check"
          ? "Check insurance benefits in AM"
          : screening.task_type === "self_pay_callback"
            ? "Offer self-pay or callback"
            : "Review insurance before scheduling",
      detail: `${lead.name || "New lead"}: ${screening.payer_name} (${lead.plan_type}), email ${lead.email || "not provided"}`,
      queue: "front_desk"
    });

    return {
      lead,
      screening,
      matchingProviders,
      task
    };
  });

    const slots = await getIntakeSlotsForProviders(
      matchingProviders.map((provider) => provider.id),
      store.read(),
      { limit: Number(req.body.limit || 3) }
    );
    result.slots = slots;
    result.availability_source = getAvailabilityMode();

  res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/intake/book", async (req, res, next) => {
  try {
    const snapshot = store.read();
    const initialLead = snapshot.leads.find((item) => item.id === req.body.lead_id);
    const resolvedSlot = await resolveSlotById(req.body.slot_id, snapshot);
    if (!initialLead) return res.status(404).json({ error: "Lead not found" });
    if (!resolvedSlot || !resolvedSlot.available) return res.status(409).json({ error: "Slot is no longer available" });
    if (!(await verifyGoogleSlotStillFree(resolvedSlot))) {
      return res.status(409).json({ error: "Google Calendar now shows that time as busy" });
    }

    const result = store.update((data) => {
    const lead = data.leads.find((item) => item.id === req.body.lead_id);
      const provider = data.providers.find((item) => item.id === resolvedSlot.provider_id);
      const slot = resolvedSlot.source === "demo_slots" ? data.slots.find((item) => item.id === req.body.slot_id) : resolvedSlot;

    if (!lead) return { error: "Lead not found", statusCode: 404 };
    if (!slot || !slot.available) return { error: "Slot is no longer available", statusCode: 409 };

      if (resolvedSlot.source === "demo_slots") {
        slot.available = false;
      }

    const appointment = {
      id: makeId("appt"),
      lead_id: lead.id,
      provider_id: slot.provider_id,
      slot_id: slot.id,
      start: slot.start,
      end: slot.end,
      status: "requested",
      simplepractice_status: "pending_staff_confirmation",
        availability_source: resolvedSlot.source,
        calendar_id: resolvedSlot.calendar_id || null,
        calendar_hold_status: "not_requested",
      created_at: new Date().toISOString()
    };
    data.appointments.push(appointment);

    lead.appointment_status = "requested";
    lead.simplepractice_status = "intake_packet_queued";
    lead.assigned_provider_id = provider?.id || null;

    const packetMessage = {
      id: makeId("msg"),
      lead_id: lead.id,
      type: "intake_packet",
      to: lead.email || lead.phone,
      status: "queued",
      body: "SimplePractice intake packet queued through approved intake workflow.",
      created_at: new Date().toISOString()
    };

    const confirmationMessage = {
      id: makeId("msg"),
      lead_id: lead.id,
      type: "confirmation",
      to: lead.phone || lead.email,
      status: "queued",
      body: `Appointment request with ${provider?.name || "provider"} for ${new Date(slot.start).toLocaleString()} is queued. Benefits will be verified by staff.`,
      created_at: new Date().toISOString()
    };

    data.messages.push(packetMessage, confirmationMessage);

    const benefitsTask = createStaffTask(data, {
      lead_id: lead.id,
      appointment_id: appointment.id,
      task_type: "benefits_check",
      title: "Check insurance benefits in AM",
      detail: `${lead.name || "New lead"} is tentatively requested with ${provider?.name || "provider"}.`,
      queue: "front_desk"
    });

    return {
      lead,
      appointment,
        slot: resolvedSlot.source === "demo_slots" ? displaySlot(slot, data.providers) : slot,
      provider,
      messages: [packetMessage, confirmationMessage],
      benefitsTask
    };
  });

    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });

  res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

function requestTextFromPayload(payload) {
  return (
    payload.message_content ||
    payload.message ||
    payload.request_detail ||
    payload.request ||
    payload.transcript_summary ||
    payload.reason ||
    "No request provided."
  );
}

function createExistingPatientRequest(data, payload, client, provider, urgency, task) {
  const requestText = requestTextFromPayload(payload);
  const email = normalizeSpokenEmail(payload.email) || normalizeSpokenEmail(client?.email);
  const created = {
    id: makeId("existing"),
    client_id: client?.id || null,
    patient_name: payload.name || client?.name || "Unknown caller",
    provider_id: provider?.id || payload.provider_id || null,
    provider_name: provider?.name || payload.provider_name || "",
    email,
    phone: payload.phone || client?.phone || "",
    request: requestText,
    message_content: requestText,
    transcript_summary: payload.transcript_summary || requestText,
    urgency: urgency.urgency,
    queue: task.queue,
    status: "open",
    task_id: task.id,
    created_at: new Date().toISOString()
  };
  data.existingPatientRequests.push(created);
  return created;
}

function routeCurrentClient(payload) {
  const result = store.update((data) => {
    const client = lookupCurrentClient(payload, data.currentClients);
    const requestedProvider = findProviderByName(payload.provider_name, data.providers);
    const provider = requestedProvider || (client ? data.providers.find((item) => item.id === client.provider_id) : null);
    const requestText = requestTextFromPayload(payload);
    const email = normalizeSpokenEmail(payload.email) || normalizeSpokenEmail(client?.email);
    const urgency = detectUrgency(requestText);
    const queue = urgency.route === "human_escalation" ? "escalation" : urgency.route === "front_desk" ? "front_desk" : "provider";

    const task = createStaffTask(data, {
      client_id: client?.id || null,
      provider_id: provider?.id || payload.provider_id || null,
      task_type: urgency.route === "human_escalation" ? "urgent_current_client_call" : "current_client_message",
      title: client ? `Existing patient request for ${provider?.name || "provider"}` : "Unmatched existing-patient request",
      detail: [
        `Patient: ${payload.name || client?.name || "Unknown caller"}.`,
        `Provider: ${provider?.name || payload.provider_name || "not provided"}.`,
        `Email: ${email || "not provided"}.`,
        `Message: ${requestText || "No request provided."}`
      ].join(" "),
      reason: payload.reason || payload.request || "existing_patient_request",
      urgency: urgency.urgency,
      queue
    });
    const existingPatientRequest = createExistingPatientRequest(data, payload, client, provider, urgency, task);

    return {
      found: Boolean(client),
      client,
      provider,
      existingPatientRequest,
      task,
      escalation_message: urgency.message || null
    };
  });

  return { statusCode: 201, body: result };
}

app.post("/api/current-client/route", (req, res) => {
  const result = routeCurrentClient(req.body);
  res.status(result.statusCode).json(result.body);
});

app.get("*", (req, res) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({ error: error.message || "Unexpected server error" });
});

const server = http.createServer(app);
attachTwilioDeepgramBridge(server);

server.listen(port, () => {
  console.log(`Practice intake agent running at http://localhost:${port}`);
});
