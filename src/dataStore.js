const fs = require("fs");
const path = require("path");
const { normalizeEmailText, normalizeSpokenEmail } = require("./contactNormalizer");
const { createSeedData } = require("./seedData");
const { applyCanonicalProviderWorkingHours } = require("./providerWorkingHours");

function csvSet(value) {
  return new Set(
    String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function disabledAutoScheduleProviderIds() {
  return csvSet(process.env.DISABLED_AUTO_SCHEDULE_PROVIDER_IDS || "prov_robert_westerman");
}

function applySchedulingSafetyRules(data) {
  const disabledProviderIds = disabledAutoScheduleProviderIds();
  if (!disabledProviderIds.size) return data;

  for (const provider of data.providers || []) {
    if (!disabledProviderIds.has(provider.id)) continue;
    provider.new_client_slots_available = false;
    provider.availability_windows = {};
  }

  for (const slot of data.slots || []) {
    if (disabledProviderIds.has(slot.provider_id)) {
      slot.available = false;
    }
  }

  return data;
}

function normalizeContactFields(data) {
  for (const item of [...(data.leads || []), ...(data.existingPatientRequests || []), ...(data.currentClients || [])]) {
    if (item.email) {
      item.email = normalizeSpokenEmail(item.email) || "";
    }
  }

  for (const task of data.staffTasks || []) {
    delete task.due_at;
    if (task.detail) {
      task.detail = normalizeEmailText(task.detail);
    }
  }

  for (const message of data.messages || []) {
    if (message.to) {
      message.to = normalizeSpokenEmail(message.to) || message.to;
    }
    if (message.body) {
      message.body = normalizeEmailText(message.body);
    }
  }

  return data;
}

class DataStore {
  constructor(filePath = process.env.DATA_FILE || path.join(process.cwd(), "data", "db.json")) {
    this.filePath = filePath;
    this.ensure();
  }

  ensure() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(this.filePath)) {
      this.write(createSeedData());
    }
  }

  read() {
    return this.normalize(JSON.parse(fs.readFileSync(this.filePath, "utf8")));
  }

  write(data) {
    this.normalize(data);
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, this.filePath);
  }

  normalize(data) {
    const seed = createSeedData();
    for (const [key, value] of Object.entries(seed)) {
      if (typeof data[key] === "undefined") {
        data[key] = Array.isArray(value) ? [] : value;
      }
    }
    if (!Array.isArray(data.existingPatientRequests)) data.existingPatientRequests = [];
    normalizeContactFields(data);
    applyCanonicalProviderWorkingHours(data);
    applySchedulingSafetyRules(data);
    return data;
  }

  update(mutator) {
    const data = this.read();
    const result = mutator(data);
    this.write(data);
    return result;
  }

  reset() {
    const fresh = createSeedData();
    this.write(fresh);
    return fresh;
  }
}

module.exports = {
  DataStore
};
