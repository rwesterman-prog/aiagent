const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

function loadVoiceToolExecutor() {
  delete require.cache[require.resolve("../src/voiceToolExecutor")];
  delete require.cache[require.resolve("../src/calendarService")];
  delete require.cache[require.resolve("../src/dataStore")];
  return require("../src/voiceToolExecutor");
}

test("phone new-client screening creates staff follow-up without offered slots", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-intake-agent-"));
  const previousDataFile = process.env.DATA_FILE;
  const previousGoogleEnabled = process.env.GOOGLE_CALENDAR_ENABLED;

  process.env.DATA_FILE = path.join(tempDir, "db.json");
  process.env.GOOGLE_CALENDAR_ENABLED = "false";

  try {
    const { screenNewClientForFollowup } = loadVoiceToolExecutor();
    const screened = await screenNewClientForFollowup({
      name: "Second Option Test",
      phone: "6025550100",
      email: "Only Person at Example dot com",
      insurance_name: "Blue Cross Blue Shield",
      plan_type: "commercial",
      state: "AZ",
      requested_service: "psychiatric_evaluation_new_client"
    });

    assert.equal(screened.screening.status, "ACCEPTED");
    assert.deepEqual(screened.slots, []);
    assert.equal(screened.lead.email, "onlyperson@example.com");
    assert.deepEqual(screened.lead.offered_slots, []);
    assert.match(screened.lead.scheduling_notes, /does not offer or book appointment times/);
    assert.equal(screened.task.task_type, "scheduling_followup");
    assert.equal(Object.hasOwn(screened.task, "due_at"), false);
  } finally {
    if (previousDataFile === undefined) {
      delete process.env.DATA_FILE;
    } else {
      process.env.DATA_FILE = previousDataFile;
    }

    if (previousGoogleEnabled === undefined) {
      delete process.env.GOOGLE_CALENDAR_ENABLED;
    } else {
      process.env.GOOGLE_CALENDAR_ENABLED = previousGoogleEnabled;
    }

  }
});

test("routes existing patient requests into their own bin", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-intake-agent-"));
  const previousDataFile = process.env.DATA_FILE;

  process.env.DATA_FILE = path.join(tempDir, "db.json");

  try {
    const { executeVoiceTool } = loadVoiceToolExecutor();
    const result = await executeVoiceTool("route_current_client_voicemail", {
      name: "Jamie Rivera",
      provider_name: "Robert Westerman",
      email: "Jamie dot New at Example dot com",
      request: "Please tell Robert that I am out of my medication and would like a refill appointment.",
      message_content: "Please tell Robert that I am out of my medication and would like a refill appointment.",
      reason: "provider_message"
    });

    assert.equal(result.found, true);
    assert.equal(result.existingPatientRequest.patient_name, "Jamie Rivera");
    assert.match(result.existingPatientRequest.provider_name, /Robert Westerman/);
    assert.equal(result.existingPatientRequest.email, "jamie.new@example.com");
    assert.match(result.task.detail, /jamie\.new@example\.com/);
    assert.equal(
      result.existingPatientRequest.request,
      "Please tell Robert that I am out of my medication and would like a refill appointment."
    );
    assert.equal(
      result.existingPatientRequest.message_content,
      "Please tell Robert that I am out of my medication and would like a refill appointment."
    );
    assert.match(result.task.detail, /Please tell Robert/);
    assert.equal(result.task.task_type, "current_client_message");
    assert.equal(Object.hasOwn(result.task, "due_at"), false);
  } finally {
    if (previousDataFile === undefined) {
      delete process.env.DATA_FILE;
    } else {
      process.env.DATA_FILE = previousDataFile;
    }
  }
});

test("routes existing patient provider messages with phonetic provider names", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-intake-agent-"));
  const previousDataFile = process.env.DATA_FILE;

  process.env.DATA_FILE = path.join(tempDir, "db.json");

  try {
    const { executeVoiceTool } = loadVoiceToolExecutor();
    const result = await executeVoiceTool("route_current_client_voicemail", {
      name: "Taylor Brooks",
      provider_name: "Cara Masters",
      email: "taylor@example.com",
      message_content: "Please ask Kara to call me about my medication.",
      reason: "provider_message"
    });

    assert.equal(result.provider.id, "prov_kara_masters");
    assert.equal(result.existingPatientRequest.provider_name, "Kara Masters");
    assert.match(result.task.detail, /Kara Masters/);
    assert.match(result.task.detail, /Please ask Kara/);
  } finally {
    if (previousDataFile === undefined) {
      delete process.env.DATA_FILE;
    } else {
      process.env.DATA_FILE = previousDataFile;
    }
  }
});
