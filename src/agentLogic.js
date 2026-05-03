function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizePhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function statusToOutcome(status) {
  if (status === "accepted") return "ACCEPTED";
  if (status === "maybe") return "MAYBE_ACCEPTED";
  if (status === "not_accepted") return "NOT_ACCEPTED";
  return "UNKNOWN";
}

function planMatches(rulePlanType, requestedPlanType) {
  const rulePlan = normalize(rulePlanType);
  const requestedPlan = normalize(requestedPlanType || "unknown");
  if (!requestedPlan || requestedPlan === "unknown" || requestedPlan === "unsure") return true;
  return rulePlan === requestedPlan;
}

function stateMatches(ruleState, requestedState) {
  const rule = normalize(ruleState || "national");
  const requested = normalize(requestedState || "AZ");
  return rule === "national" || rule === requested;
}

function scorePayerRule(rule, insuranceName, planType, state) {
  if (!rule.active) return 0;
  if (!stateMatches(rule.state, state)) return 0;
  if (!planMatches(rule.plan_type, planType)) return 0;

  const query = normalize(insuranceName || planType);
  const payerName = normalize(rule.payer_name);
  const aliases = (rule.aliases || []).map(normalize);
  const candidates = [payerName, ...aliases].filter(Boolean);

  if (!query) return rule.plan_type === "self_pay" ? 15 : 0;
  if (candidates.includes(query)) return 100;
  if (candidates.some((candidate) => candidate.includes(query) || query.includes(candidate))) return 70;

  const queryWords = new Set(query.split(" "));
  const bestWordOverlap = candidates.reduce((best, candidate) => {
    const words = candidate.split(" ");
    const matches = words.filter((word) => queryWords.has(word)).length;
    return Math.max(best, matches / Math.max(words.length, 1));
  }, 0);

  return bestWordOverlap >= 0.5 ? Math.round(bestWordOverlap * 50) : 0;
}

function findPayerMatch(insuranceName, planType, state, payerRules) {
  const matches = payerRules
    .map((rule) => ({ rule, score: scorePayerRule(rule, insuranceName, planType, state) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return matches[0]?.rule || null;
}

function payerMessage(outcome, rule, planType) {
  const normalizedPlan = normalize(planType);

  if (outcome === "ACCEPTED" && normalizedPlan === "medicaid") {
    return "That Medicaid plan appears to be one we generally accept. Our team will still verify the details and follow up.";
  }

  if (outcome === "ACCEPTED") {
    return "That is an insurance we generally accept. Benefits are still verified by our office, and a staff member will follow up.";
  }

  if (outcome === "MAYBE_ACCEPTED") {
    return "That plan needs staff review. I can collect your information and send it to our scheduling team so they can check it in the morning.";
  }

  if (outcome === "NOT_ACCEPTED") {
    return "At this time, that plan does not appear to be one we accept. We may be able to offer self-pay options or have the office follow up with you.";
  }

  return "I do not want to give you the wrong information. I will collect your details and have the team review that insurance in the morning.";
}

function screenInsurance({ insurance_name, plan_type, state = "AZ" }, payerRules) {
  const rule = findPayerMatch(insurance_name, plan_type, state, payerRules);

  if (!rule) {
    const normalizedPlan = normalize(plan_type);
    if (normalizedPlan === "medicaid" || normalizedPlan === "medicare") {
      const payerName = normalizedPlan === "medicaid" ? "AHCCCS / Medicaid" : "Medicare";
      return {
        status: "NOT_ACCEPTED",
        payer_rule_id: null,
        payer_name: insurance_name || payerName,
        message: payerMessage("NOT_ACCEPTED", null, normalizedPlan),
        allow_scheduling: false,
        create_task: true,
        task_type: "self_pay_callback",
        notes:
          "Practice does not accept Medicaid/AHCCCS, Medicare, Medicare Advantage, or related public-program plans."
      };
    }

    return {
      status: "UNKNOWN",
      payer_rule_id: null,
      payer_name: insurance_name || "Unknown plan",
      message: payerMessage("UNKNOWN", null, plan_type),
      allow_scheduling: false,
      create_task: true,
      task_type: "insurance_review"
    };
  }

  const status = statusToOutcome(rule.status);
  const allowScheduling = status === "ACCEPTED";

  return {
    status,
    payer_rule_id: rule.id,
    payer_name: rule.payer_name,
    message: payerMessage(status, rule, rule.plan_type),
    allow_scheduling: allowScheduling,
    create_task: true,
    task_type: status === "ACCEPTED" ? "benefits_check" : status === "NOT_ACCEPTED" ? "self_pay_callback" : "insurance_review",
    notes: rule.notes
  };
}

function serviceMatches(provider, serviceRequested) {
  const requested = normalize(serviceRequested);
  if (!requested || requested === "something else") return true;
  if (
    requested === "psychiatric evaluation for new client" ||
    requested === "psychiatric evaluation" ||
    requested === "psychiatric evaluation new client"
  ) {
    return (provider.services || []).map(normalize).some((service) => service === "evaluation" || service === "medication management");
  }
  if (requested === "medication refill appointment" || requested === "medication refill") {
    return (provider.services || []).map(normalize).includes("medication management");
  }
  return (provider.services || []).map(normalize).includes(requested);
}

function genderMatches(provider, preference) {
  const requested = normalize(preference || "no_preference");
  if (!requested || requested === "no preference" || requested === "no_preference") return true;
  return normalize(provider.gender_label) === requested;
}

function providerCanSeePayer(providerId, payerRuleId, providerPayerRules) {
  if (!payerRuleId) return false;
  return providerPayerRules.some(
    (rule) => rule.provider_id === providerId && rule.payer_rule_id === payerRuleId && rule.can_see
  );
}

function hasAvailabilityWindows(provider) {
  return Object.values(provider.availability_windows || {}).some((windows) => Array.isArray(windows) && windows.length > 0);
}

function findMatchingProviders(input, providers, providerPayerRules) {
  const {
    service_requested,
    payer_status,
    payer_rule_id,
    provider_gender_preference,
    state = "AZ"
  } = input;

  if (payer_status !== "ACCEPTED") return [];

  return providers.filter((provider) => {
    if (!provider.accepts_new_clients || !provider.new_client_slots_available) return false;
    if (!hasAvailabilityWindows(provider)) return false;
    if (!provider.states_licensed.map(normalize).includes(normalize(state))) return false;
    if (!serviceMatches(provider, service_requested)) return false;
    if (!genderMatches(provider, provider_gender_preference)) return false;
    return providerCanSeePayer(provider.id, payer_rule_id, providerPayerRules);
  });
}

function getAvailableIntakeSlots(providerIds, slots, limit = 6) {
  const idSet = new Set(providerIds);
  return slots
    .filter((slot) => slot.available && slot.type === "new_client_intake" && idSet.has(slot.provider_id))
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .slice(0, limit);
}

function lookupCurrentClient({ phone, name, dob }, currentClients) {
  const cleanPhone = normalizePhone(phone);
  const cleanName = normalize(name);
  const cleanDob = String(dob || "").trim();

  return (
    currentClients.find((client) => cleanPhone && normalizePhone(client.phone) === cleanPhone) ||
    currentClients.find((client) => cleanName && normalize(client.name) === cleanName && (!cleanDob || client.dob === cleanDob)) ||
    null
  );
}

function detectUrgency(text) {
  const normalized = normalize(text);
  const emergencyPatterns = [
    "suicide",
    "suicidal",
    "kill myself",
    "kill someone",
    "homicide",
    "homicidal",
    "cannot stay safe",
    "cant stay safe",
    "overdose",
    "emergency"
  ];

  if (emergencyPatterns.some((pattern) => normalized.includes(pattern))) {
    return {
      urgency: "emergency",
      route: "human_escalation",
      message:
        "If this is an emergency, please hang up and dial 911. I will also alert the office escalation queue."
    };
  }

  if (normalized.includes("refill") || normalized.includes("medication")) {
    return { urgency: "routine", route: "provider" };
  }

  if (normalized.includes("billing") || normalized.includes("insurance")) {
    return { urgency: "routine", route: "front_desk" };
  }

  return { urgency: "routine", route: "provider" };
}

module.exports = {
  detectUrgency,
  findMatchingProviders,
  findPayerMatch,
  getAvailableIntakeSlots,
  hasAvailabilityWindows,
  lookupCurrentClient,
  normalize,
  normalizePhone,
  screenInsurance
};
