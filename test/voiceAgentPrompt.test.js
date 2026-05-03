const test = require("node:test");
const assert = require("node:assert/strict");

const {
  audioBufferMs,
  audioBufferSizeBytes,
  buildSettings,
  makeVoiceFriendlyResult,
  shouldEndAfterTool
} = require("../src/twilioDeepgramBridge");

test("phone agent does not expose booking or appointment verification workflows", () => {
  const previousPrompt = process.env.VOICE_AGENT_PROMPT;
  delete process.env.VOICE_AGENT_PROMPT;

  try {
    const settings = buildSettings();
    const prompt = settings.agent.think.prompt;
    const greeting = settings.agent.greeting;
    const toolNames = settings.agent.think.functions.map((tool) => tool.name);

    assert.match(greeting, /I am Annie, a virtual assistant with the clinic/);
    assert.match(greeting, /potentially become a new client/);
    assert.match(
      prompt,
      /How can I help today\? I can get a message to your provider or relay a request to the office\./
    );
    assert.match(prompt, /we are glad you reached out/);
    assert.match(prompt, /competitive cash prices/);
    assert.match(prompt, /Do not offer, hold, book, confirm, verify, or look up appointment times over the phone/);
    assert.match(prompt, /After new-client screening, do not offer appointment times/);
    assert.doesNotMatch(prompt, /say end call/i);
    assert.doesNotMatch(prompt, /end call at any time/i);
    assert.doesNotMatch(prompt, /verify_existing_patient_appointment/);
    assert.doesNotMatch(prompt, /get_existing_patient_appointment_slots/);
    assert.doesNotMatch(prompt, /create_existing_patient_appointment_request/);
    assert.doesNotMatch(prompt, /create_appointment_request_or_hold/);

    assert.deepEqual(
      toolNames.filter((name) => name.includes("appointment") || name.includes("slot") || name.includes("hold")),
      []
    );
  } finally {
    if (previousPrompt === undefined) {
      delete process.env.VOICE_AGENT_PROMPT;
    } else {
      process.env.VOICE_AGENT_PROMPT = previousPrompt;
    }
  }
});

test("voice agent uses lower latency Deepgram settings by default", () => {
  const previousBufferChunks = process.env.AUDIO_BUFFER_CHUNKS;
  const previousExtraKeyterms = process.env.DEEPGRAM_KEYTERMS_EXTRA;

  delete process.env.AUDIO_BUFFER_CHUNKS;
  delete process.env.DEEPGRAM_KEYTERMS_EXTRA;

  try {
    const settings = buildSettings();
    const listenProvider = settings.agent.listen.provider;

    assert.equal(audioBufferSizeBytes(), 8 * 160);
    assert.equal(audioBufferMs(), 160);
    assert.equal(Object.hasOwn(listenProvider, "endpointing"), false);
    assert.equal(Object.hasOwn(listenProvider, "utterance_end_ms"), false);
    assert.ok(listenProvider.keyterms.includes("BCBS"));
    assert.ok(listenProvider.keyterms.includes("UnitedHealthcare"));
    assert.ok(listenProvider.keyterms.includes("Banner Aetna"));
  } finally {
    if (previousBufferChunks === undefined) {
      delete process.env.AUDIO_BUFFER_CHUNKS;
    } else {
      process.env.AUDIO_BUFFER_CHUNKS = previousBufferChunks;
    }
    if (previousExtraKeyterms === undefined) {
      delete process.env.DEEPGRAM_KEYTERMS_EXTRA;
    } else {
      process.env.DEEPGRAM_KEYTERMS_EXTRA = previousExtraKeyterms;
    }
  }
});

test("voice agent can use a student-owned OpenAI key through Deepgram", () => {
  const previousOpenAiKey = process.env.OPENAI_API_KEY;
  const previousEndpoint = process.env.OPENAI_CHAT_COMPLETIONS_URL;

  process.env.OPENAI_API_KEY = "sk-student-test";
  process.env.OPENAI_CHAT_COMPLETIONS_URL = "https://api.openai.com/v1/chat/completions";

  try {
    const settings = buildSettings();
    assert.equal(settings.agent.think.endpoint.url, "https://api.openai.com/v1/chat/completions");
    assert.equal(settings.agent.think.endpoint.headers.authorization, "Bearer sk-student-test");
  } finally {
    if (previousOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previousOpenAiKey;
    }

    if (previousEndpoint === undefined) {
      delete process.env.OPENAI_CHAT_COMPLETIONS_URL;
    } else {
      process.env.OPENAI_CHAT_COMPLETIONS_URL = previousEndpoint;
    }
  }
});

test("new client phone screening creates staff follow-up without slot options", () => {
  const result = makeVoiceFriendlyResult("screen_new_client_for_followup", {
    lead: { id: "lead_test" },
    screening: { status: "ACCEPTED" },
    matchingProviders: [
      { id: "prov_kara_masters", name: "Kara Masters", profession: "Psychiatric-Mental Health Nursing" }
    ],
    slots: [
      {
        id: "slot_1",
        start: "2026-05-04T16:00:00.000Z",
        end: "2026-05-04T17:00:00.000Z"
      }
    ],
    task: { id: "task_test" }
  });

  assert.equal(result.keep_call_open, true);
  assert.equal(result.slot_options, undefined);
  assert.match(result.voice_summary, /member of our staff will reach out/);
  assert.match(result.voice_summary, /Is there anything else I can help you with/);
  assert.match(result.instruction, /Do not offer appointment times/);
  assert.doesNotMatch(result.voice_summary, /end call/i);
});

test("provider messages keep the call open after saving", () => {
  const result = makeVoiceFriendlyResult("route_current_client_voicemail", {
    task: { id: "task_test" },
    existingPatientRequest: {
      request: "Please tell my provider I need a refill."
    }
  });

  assert.equal(result.keep_call_open, true);
  assert.match(result.voice_summary, /message saved/);
  assert.match(result.voice_summary, /Is there anything else I can help you with/);
  assert.doesNotMatch(result.voice_summary, /end call/i);
  assert.equal(shouldEndAfterTool("route_current_client_voicemail", result), false);
});

test("scheduling followups keep the call open after saving", () => {
  const result = makeVoiceFriendlyResult("create_scheduling_followup", {
    id: "task_test"
  });

  assert.equal(result.keep_call_open, true);
  assert.equal(shouldEndAfterTool("create_scheduling_followup", result), false);
});

test("end call requires an explicit caller request flag", () => {
  assert.equal(shouldEndAfterTool("end_call", { ending_call: true }), true);
  assert.equal(shouldEndAfterTool("end_call", { ending_call: false }), false);
  assert.equal(shouldEndAfterTool("end_call", {}), false);
});
