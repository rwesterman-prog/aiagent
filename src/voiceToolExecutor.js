const crypto = require("crypto");
const { DataStore } = require("./dataStore");
const {
  detectUrgency,
  findMatchingProviders,
  lookupCurrentClient,
  screenInsurance
} = require("./agentLogic");
const { normalizeSpokenEmail } = require("./contactNormalizer");
const { findProviderByName } = require("./providerMatcher");

const store = new DataStore();

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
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
  if (!Array.isArray(data.existingPatientRequests)) data.existingPatientRequests = [];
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
  return store.update((data) => {
    const client = lookupCurrentClient(payload, data.currentClients);
    const requestedProvider = findProviderByName(payload.provider_name, data.providers);
    const provider = requestedProvider || (client ? data.providers.find((item) => item.id === client.provider_id) : null);
    const requestText = requestTextFromPayload(payload);
    const email = normalizeSpokenEmail(payload.email) || normalizeSpokenEmail(client?.email);
    const urgency = detectUrgency(requestText);
    const queue =
      urgency.route === "human_escalation" ? "escalation" : urgency.route === "front_desk" ? "front_desk" : "provider";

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
}

async function screenNewClientForFollowup(payload) {
  const snapshot = store.read();
  const screening = screenInsurance(
    {
      insurance_name: payload.insurance_name,
      plan_type: payload.plan_type,
      state: payload.state || "AZ"
    },
    snapshot.payerRules
  );

  const matchingProviders = findMatchingProviders(
    {
      service_requested: payload.requested_service || "psychiatric_evaluation_new_client",
      payer_status: screening.status,
      payer_rule_id: screening.payer_rule_id,
      provider_gender_preference: "no_preference",
      state: payload.state || "AZ"
    },
    snapshot.providers,
    snapshot.providerPayerRules
  );

  const slots = [];
  const email = normalizeSpokenEmail(payload.email);

  const result = store.update((data) => {
    const lead = {
      id: makeId("lead"),
      name: payload.name || "Unknown caller",
      dob: "",
      phone: payload.phone || "",
      email,
      insurance_name: payload.insurance_name || "",
      plan_type: payload.plan_type || "unknown",
      state: payload.state || "AZ",
      provider_preference: "no_preference",
      requested_service: payload.requested_service || "psychiatric_evaluation_new_client",
      preferred_times: "",
      requested_action: "Psychiatric evaluation for new client",
      offered_slots: [],
      scheduling_notes: "Phone agent does not offer or book appointment times. Staff follow-up needed.",
      screening_status: screening.status,
      appointment_status: "staff_followup",
      benefits_check_needed: screening.status === "ACCEPTED" && payload.plan_type !== "self_pay",
      simplepractice_status: "not_sent",
      call_summary: payload.call_summary || "",
      created_at: new Date().toISOString()
    };

    data.leads.push(lead);

    const taskTitle =
      screening.status === "ACCEPTED"
        ? "Follow up for new-client psychiatric evaluation"
        : screening.status === "NOT_ACCEPTED"
          ? "Offer self-pay or callback"
          : "Review insurance before scheduling";

    const task = createStaffTask(data, {
      lead_id: lead.id,
      task_type: screening.status === "ACCEPTED" ? "scheduling_followup" : screening.task_type,
      title: taskTitle,
      detail: `${lead.name || "New lead"}: ${screening.payer_name} (${lead.plan_type}), state ${lead.state}, email ${lead.email || "not provided"}.`,
      queue: "front_desk"
    });

    return {
      lead,
      screening,
      matchingProviders,
      has_provider_coverage: matchingProviders.length > 0,
      slots,
      task
    };
  });

  return result;
}

function createSchedulingFollowup(payload) {
  return store.update((data) => {
    const lead = payload.lead_id ? data.leads.find((item) => item.id === payload.lead_id) : null;
    const client = payload.client_id ? data.currentClients.find((item) => item.id === payload.client_id) : null;
    const existingPatientRequest = payload.existing_patient_request_id
      ? data.existingPatientRequests?.find((item) => item.id === payload.existing_patient_request_id)
      : null;
    const title =
      payload.title ||
      (existingPatientRequest
        ? "Follow up for existing-patient appointment"
        : client
          ? "Follow up for medication refill appointment"
          : "Follow up for new-client psychiatric evaluation");
    const detail =
      payload.detail ||
      [
        lead ? `${lead.name || "Unknown caller"} requested scheduling follow-up.` : null,
        client ? `${client.name} requested scheduling follow-up.` : null,
        existingPatientRequest ? `${existingPatientRequest.patient_name || "Existing patient"} requested scheduling follow-up.` : null,
        existingPatientRequest?.provider_name ? `Provider: ${existingPatientRequest.provider_name}.` : null,
        payload.state ? `State: ${payload.state}.` : null,
        payload.insurance_name ? `Insurance: ${payload.insurance_name}.` : null,
        payload.declined_slots ? `Caller declined offered slots: ${payload.declined_slots}.` : null,
        payload.summary || null
      ]
        .filter(Boolean)
        .join(" ");

    if (existingPatientRequest) {
      existingPatientRequest.status = "staff_followup";
      existingPatientRequest.scheduling_notes = [
        existingPatientRequest.scheduling_notes,
        payload.summary,
        payload.declined_slots ? `Declined: ${payload.declined_slots}` : null
      ]
        .filter(Boolean)
        .join(" ");
      existingPatientRequest.updated_at = new Date().toISOString();
    }

    if (lead) {
      lead.appointment_status = "staff_followup";
      lead.scheduling_notes = [lead.scheduling_notes, payload.summary, payload.declined_slots ? `Declined: ${payload.declined_slots}` : null]
        .filter(Boolean)
        .join(" ");
    }

    return createStaffTask(data, {
      lead_id: lead?.id || payload.lead_id || null,
      client_id: client?.id || payload.client_id || null,
      existing_patient_request_id: existingPatientRequest?.id || payload.existing_patient_request_id || null,
      task_type: payload.task_type || "scheduling_followup",
      title,
      detail,
      queue: "front_desk"
    });
  });
}

async function executeVoiceTool(name, args = {}) {
  const data = store.read();

  switch (name) {
    case "lookup_current_client": {
      const client = lookupCurrentClient(args, data.currentClients);
      return { found: Boolean(client), client };
    }
    case "route_current_client_voicemail":
      return routeCurrentClient(args);
    case "check_payer_rule":
      return screenInsurance(args, data.payerRules);
    case "find_matching_providers":
      return findMatchingProviders(args, data.providers, data.providerPayerRules);
    case "screen_new_client_for_followup":
      return screenNewClientForFollowup(args);
    case "create_scheduling_followup":
      return createSchedulingFollowup(args);
    case "create_staff_task":
      return store.update((mutableData) =>
        createStaffTask(mutableData, {
          lead_id: args.lead_id || null,
          client_id: args.client_id || null,
          task_type: args.task_type || "staff_callback",
          title: args.title || "Staff callback",
          detail: args.detail || "",
          queue: args.queue || "front_desk"
        })
      );
    default:
      return { error: `Unknown voice tool: ${name}` };
  }
}

module.exports = {
  createSchedulingFollowup,
  executeVoiceTool,
  routeCurrentClient,
  screenNewClientForFollowup
};
