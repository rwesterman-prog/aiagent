const WebSocket = require("ws");
const { WebSocketServer } = require("ws");
const { executeVoiceTool } = require("./voiceToolExecutor");

const DEEPGRAM_AGENT_URL = "wss://agent.deepgram.com/v1/agent/converse";
const TWILIO_MULAW_20MS_BYTES = 160;
const DEFAULT_AUDIO_BUFFER_CHUNKS = 8;
const DEFAULT_CALL_END_DELAY_MS = 6000;
const DEFAULT_DEEPGRAM_KEEPALIVE_MS = 4000;
const DEFAULT_WS_PING_MS = 25000;
const DEFAULT_PRACTICE_NAME = "Camelback Integrated Health and Wellness";
const DEFAULT_ASSISTANT_NAME = "Annie";
const EMERGENCY_SCRIPT = "If this is an emergency, please hang up and dial 911.";
const DEFAULT_DEEPGRAM_KEYTERMS = [
  "AHCCCS",
  "Mercy Care",
  "Aetna",
  "Cigna",
  "Optum",
  "Blue Cross",
  "BCBS",
  "Blue Shield",
  "UnitedHealthcare",
  "United Health Care",
  "UHC",
  "Banner Aetna",
  "Evernorth",
  "Medicaid",
  "Medicare"
];

function makeVoiceFriendlyResult(toolName, result) {
  if (!result || typeof result !== "object") return result;

  if (toolName === "screen_new_client_for_followup") {
    return {
      keep_call_open: true,
      lead: result.lead,
      screening: result.screening,
      matching_providers: result.matchingProviders?.map((provider) => ({
        provider_id: provider.id,
        name: provider.name,
        profession: provider.profession
      })),
      has_provider_coverage: Boolean(result.has_provider_coverage),
      followup_task: result.task,
      voice_summary:
        "Excellent, a member of our staff will reach out as soon as we get to the office. Is there anything else I can help you with?",
      instruction:
        "Say the voice_summary in plain language, then wait for the caller's next request. Do not offer appointment times. Do not call booking or appointment verification tools. Do not say IDs, JSON, asterisks, or Markdown."
    };
  }

  if (toolName === "create_scheduling_followup" || toolName === "route_current_client_voicemail" || toolName === "create_staff_task") {
    return {
      ...result,
      keep_call_open: true,
      voice_summary:
        "I have that message saved for our team. Is there anything else I can help you with?",
      instruction:
        "Say the voice_summary in plain language, then wait for the caller's next request. If the caller says no, no thank you, goodbye, or they are done, call end_call with final_message exactly Ok, have a great day. Do not say IDs, JSON, asterisks, or Markdown."
    };
  }

  return result;
}

function callEndDelayMs() {
  const parsed = Number(process.env.CALL_END_DELAY_MS || DEFAULT_CALL_END_DELAY_MS);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : DEFAULT_CALL_END_DELAY_MS;
}

function audioBufferChunks() {
  const parsed = Number(process.env.AUDIO_BUFFER_CHUNKS || DEFAULT_AUDIO_BUFFER_CHUNKS);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 20 ? parsed : DEFAULT_AUDIO_BUFFER_CHUNKS;
}

function audioBufferSizeBytes() {
  return audioBufferChunks() * TWILIO_MULAW_20MS_BYTES;
}

function audioBufferMs() {
  return audioBufferChunks() * 20;
}

function deepgramKeepAliveMs() {
  const parsed = Number(process.env.DEEPGRAM_KEEPALIVE_MS || DEFAULT_DEEPGRAM_KEEPALIVE_MS);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : DEFAULT_DEEPGRAM_KEEPALIVE_MS;
}

function websocketPingMs() {
  const parsed = Number(process.env.WEBSOCKET_PING_MS || DEFAULT_WS_PING_MS);
  return Number.isFinite(parsed) && parsed >= 5000 ? parsed : DEFAULT_WS_PING_MS;
}

function csvValues(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function deepgramKeyterms() {
  return [...new Set([practiceName(), ...DEFAULT_DEEPGRAM_KEYTERMS, ...csvValues(process.env.DEEPGRAM_KEYTERMS_EXTRA)])];
}

function practiceName() {
  return process.env.PRACTICE_NAME || DEFAULT_PRACTICE_NAME;
}

function assistantName() {
  return process.env.ASSISTANT_NAME || DEFAULT_ASSISTANT_NAME;
}

function defaultAgentGreeting() {
  return `Thank you for calling ${practiceName()}. ${EMERGENCY_SCRIPT} I am ${assistantName()}, a virtual assistant with the clinic. Are you a current client, or are you looking to potentially become a new client?`;
}

function shouldEndAfterTool(toolName, result) {
  if (toolName === "end_call") return result?.ending_call === true;
  if (toolName === "create_scheduling_followup") return Boolean(result?.id) && !result?.keep_call_open;
  if (toolName === "route_current_client_voicemail") return Boolean(result?.task) && !result?.keep_call_open;
  if (toolName === "create_staff_task") return Boolean(result?.id) && !result?.keep_call_open;
  return false;
}

function buildAgentPrompt() {
  const clinicName = practiceName();
  const agentName = assistantName();

  return [
    `You are the virtual intake and scheduling assistant for ${clinicName}, a psychiatric practice.`,
    "You are speaking by phone. Be concise, warm, and structured.",
    `The emergency opening script is: ${EMERGENCY_SCRIPT}`,
    `Your Deepgram greeting starts by thanking the caller, then says the emergency opening script, introduces you as ${agentName}, a virtual assistant with the clinic, then asks whether the caller is current or looking to potentially become a new client. If you ever need to repeat emergency language, use that exact script.`,
    "Use plain spoken language only. Never use Markdown, asterisks, bullet symbols, numbered-list punctuation, code formatting, JSON, IDs, or raw timestamps in anything you say out loud.",
    "Do not offer, hold, book, confirm, verify, or look up appointment times over the phone.",
    "Only call end_call when the caller explicitly asks to end the call, says goodbye, says they are done, or says no/no thank you after you ask whether there is anything else you can help with.",
    "If the caller answers no, no thank you, that is all, goodbye, or they are done after you ask whether there is anything else you can help with, call end_call with final_message exactly: Ok, have a great day.",
    "Do not teach callers any hang-up command.",
    "First ask whether the caller is a current client or looking to potentially become a new client.",
    "For a prospective or new client, the appointment option is psychiatric evaluation for new client.",
    "When the caller says they are looking to potentially become a new client, say exactly: Great, we are glad you reached out and hope to assist you in your mental health journey. We offer an array of services and would love to get you set up to see if we are the right fit for you. Are you looking for psychiatric services?",
    "After the caller confirms psychiatric services, say exactly: Great, we accept most major commercial plans. We do not take Medicare or Medicaid, but we offer competitive cash prices.",
    "When the caller says they are an existing patient or current client, ask exactly: How can I help today? I can get a message to your provider or relay a request to the office.",
    "After an existing patient answers that menu question, follow only the workflow for that request type.",
    "If an existing patient wants to get a message to their provider, ask: What message would you like me to send to your provider?",
    "For provider messages and general requests, the route_current_client_voicemail request field must contain the caller's exact message content, not just the category or the words get a message to my provider.",
    "When calling route_current_client_voicemail for a provider message or general request, set message_content to the exact message the caller dictated.",
    "Provider names may be heard phonetically. If the caller gives only a unique last name, first name, or approximate pronunciation, use that provider name in the tool call.",
    "If a caller asks to verify, confirm, check, book, schedule, reschedule, or cancel an appointment, do not look up or offer times. Collect their name, provider name if known, email, and exact request, then route it to staff.",
    "Do not ask new clients to choose from a service menu. Only ask whether they are looking for psychiatric services. If they say yes or sound likely, use requested_service psychiatric_evaluation_new_client in new-client tool calls.",
    "Do not ask callers for date of birth.",
    "A caller name is helpful but not required. Ask for it once only.",
    "When asking for the caller's name, say: Can I get your first and last name?",
    "Never say: Name please.",
    "Never repeat the same question more than once. If the name is unclear, skipped, or not captured, continue and use Unknown caller in tool calls.",
    "Ask the exact question: what state are you located in?",
    "The caller may answer Arizona, Oregon, or Washington. Convert those to AZ, OR, or WA in tool calls.",
    "If the caller is not in Arizona, Oregon, or Washington, say staff will need to review and create a staff task.",
    "For new clients, collect phone, email, client state, insurance name, and plan type. Try to collect name once, but continue if it is unclear.",
    "When passing email to tools, convert spoken email phrases into normal email format, for example c newman at camelback recovery dot com becomes cnewman@camelbackrecovery.com.",
    "When asking plan type, ask exactly: Is this a commercial plan, like through an employer, or is this a Medicaid, Medicare, or Marketplace plan?",
    "Do not list self-pay as an option when asking plan type. If the caller volunteers self-pay, use self_pay in the tool call.",
    "Do not ask provider preference.",
    "Do not ask what days or times work.",
    "Do not summarize the caller's information back to them.",
    "Only offer providers licensed for the caller's state. Use provider data returned by tools and never invent providers, licenses, or states.",
    "For existing patients, do not screen insurance.",
    "For any existing-patient request, ask for their name, provider name, email, and the exact message or request content, then call route_current_client_voicemail.",
    "After new-client screening, do not offer appointment times. Say exactly: Excellent, a member of our staff will reach out as soon as we get to the office. Is there anything else I can help you with?",
    "Do not hang up automatically after a provider message, general request, staff callback, staff review, or scheduling follow-up.",
    "After saving work for staff, ask exactly: Is there anything else I can help you with?",
    "When you call end_call, use final_message exactly Ok, have a great day unless you have already said that closing line.",
    "Do not say checking availability.",
    "Always create a staff task for scheduling follow-up when the caller is eligible or needs review.",
    "Do not run new-client intake for an existing patient.",
    "Requested service for new clients must be psychiatric_evaluation_new_client, therapy, or something else.",
    "Plan type must be commercial, medicaid, medicare, marketplace, self_pay, or unknown.",
    "You do not verify benefits, active coverage, deductible, copay, authorization, or network status.",
    "Only say an insurance is generally accepted if check_payer_rule or screen_new_client_for_followup returns ACCEPTED.",
    `${clinicName} does not accept Medicaid, AHCCCS, Medicare, or Medicare Advantage. If the caller has one of those, do not schedule. Offer self-pay or staff callback.`,
    "Never invent accepted insurance plans. Never offer appointment times.",
    "Always explain that staff will verify benefits the next business morning when insurance is used.",
    "Do not provide medical advice, diagnosis, or treatment recommendations.",
    "If the caller describes suicidal intent, homicidal intent, inability to stay safe, overdose, or an emergency, repeat the emergency opening script, then create a staff escalation task if you have enough identifying information.",
    "If you are missing information needed for a tool, ask one short question at a time."
  ].join("\n");
}

function buildThinkConfig() {
  const think = {
    provider: {
      type: "open_ai",
      model: process.env.DEEPGRAM_THINK_MODEL || "gpt-4o-mini",
      temperature: 0.2
    },
    prompt: process.env.VOICE_AGENT_PROMPT || buildAgentPrompt(),
    functions: functionDefinitions()
  };

  if (process.env.OPENAI_API_KEY) {
    think.endpoint = {
      url: process.env.OPENAI_CHAT_COMPLETIONS_URL || "https://api.openai.com/v1/chat/completions",
      headers: {
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`
      }
    };
  }

  return think;
}

function functionDefinitions() {
  return [
    {
      name: "lookup_current_client",
      description: "Look up an existing client by phone or name.",
      parameters: {
        type: "object",
        properties: {
          phone: { type: "string" },
          name: { type: "string" }
        }
      }
    },
    {
      name: "route_current_client_voicemail",
      description: "Route an existing-patient request to provider, staff, or escalation queue.",
      parameters: {
        type: "object",
        properties: {
          phone: { type: "string" },
          name: { type: "string", description: "Existing patient's first and last name." },
          provider_name: { type: "string", description: "Provider name supplied by the existing patient. Phonetic spellings are allowed, for example Cara Masters for Kara Masters." },
          email: { type: "string", description: "Existing patient's email address." },
          provider_id: { type: "string" },
          request: { type: "string", description: "The exact message or request content the existing patient wants staff or the provider to receive. Do not use a generic category." },
          message_content: { type: "string", description: "The exact dictated message content for the provider or staff." },
          reason: { type: "string", description: "Short category for the request." },
          transcript_summary: { type: "string" }
        },
        required: ["name", "provider_name", "email", "request"]
      }
    },
    {
      name: "check_payer_rule",
      description: "Screen a payer name and plan type against the practice rules table.",
      parameters: {
        type: "object",
        properties: {
          insurance_name: { type: "string" },
          plan_type: {
            type: "string",
            enum: ["commercial", "medicaid", "medicare", "marketplace", "self_pay", "unknown"]
          },
          state: { type: "string", default: "AZ" }
        },
        required: ["insurance_name", "plan_type"]
      }
    },
    {
      name: "screen_new_client_for_followup",
      description: "Create a new-client lead, screen payer rules, match provider coverage by state, and create a staff follow-up task. Does not offer, hold, book, or verify appointment times.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Caller name if understood. If unclear, skipped, or not captured, use Unknown caller." },
          phone: { type: "string" },
          email: { type: "string" },
          insurance_name: { type: "string" },
          plan_type: {
            type: "string",
            enum: ["commercial", "medicaid", "medicare", "marketplace", "self_pay", "unknown"]
          },
          state: { type: "string", enum: ["AZ", "OR", "WA"] },
          requested_service: {
            type: "string",
            enum: ["psychiatric_evaluation_new_client", "therapy", "something else"]
          },
          call_summary: { type: "string" }
        },
        required: ["phone", "email", "state", "insurance_name", "plan_type", "requested_service"]
      }
    },
    {
      name: "create_scheduling_followup",
      description: "Create a front-desk follow-up task after the caller is screened or requests scheduling.",
      parameters: {
        type: "object",
        properties: {
          lead_id: { type: "string" },
          client_id: { type: "string" },
          existing_patient_request_id: { type: "string" },
          state: { type: "string", enum: ["AZ", "OR", "WA"] },
          insurance_name: { type: "string" },
          task_type: { type: "string" },
          title: { type: "string" },
          detail: { type: "string" },
          summary: { type: "string" }
        }
      }
    },
    {
      name: "create_staff_task",
      description: "Create a staff follow-up or escalation task.",
      parameters: {
        type: "object",
        properties: {
          lead_id: { type: "string" },
          client_id: { type: "string" },
          task_type: { type: "string" },
          title: { type: "string" },
          detail: { type: "string" },
          queue: { type: "string", enum: ["front_desk", "provider", "escalation"] }
        },
        required: ["task_type", "title", "detail"]
      }
    },
    {
      name: "end_call",
      description: "End the phone call only when the caller explicitly asks to end the call, says goodbye, says they are done, or says no/no thank you after the assistant asks whether there is anything else to help with.",
      parameters: {
        type: "object",
        properties: {
          caller_requested_end: {
            type: "boolean",
            description: "Must be true only if the caller explicitly asked to end the call, clearly said goodbye/done, or said no/no thank you after the assistant asked whether there is anything else to help with."
          },
          final_message: {
            type: "string",
            description: "Short closing message to say before the call hangs up. Use exactly: Ok, have a great day."
          },
          delay_ms: {
            type: "number",
            description: "Optional delay before closing the call. Defaults to the server setting."
          }
        },
        required: ["caller_requested_end"]
      }
    }
  ];
}

function buildSettings() {
  return {
    type: "Settings",
    flags: { history: true },
    audio: {
      input: {
        encoding: "mulaw",
        sample_rate: 8000
      },
      output: {
        encoding: "mulaw",
        sample_rate: 8000,
        container: "none"
      }
    },
    agent: {
      language: "en",
      listen: {
        provider: {
          type: "deepgram",
          model: process.env.DEEPGRAM_LISTEN_MODEL || "nova-3",
          smart_format: true,
          keyterms: deepgramKeyterms()
        }
      },
      think: buildThinkConfig(),
      speak: {
        provider: {
          type: "deepgram",
          model: process.env.DEEPGRAM_SPEAK_MODEL || "aura-2-thalia-en"
        }
      },
      greeting:
        process.env.VOICE_AGENT_GREETING ||
        defaultAgentGreeting()
    }
  };
}

function sendJson(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function safePing(socket) {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.ping();
  } catch (error) {
    console.warn("WebSocket ping failed:", error.message);
  }
}

function isJsonText(data, isBinary) {
  return !isBinary && typeof data !== "undefined";
}

async function handleFunctionCallRequest(deepgramSocket, message, context = {}) {
  const calls = Array.isArray(message.functions) ? message.functions : [];

  for (const fn of calls) {
    if (fn.client_side === false) continue;

    let args = {};
    try {
      args = fn.arguments ? JSON.parse(fn.arguments) : {};
    } catch (error) {
      args = { raw_arguments: fn.arguments, parse_error: error.message };
    }

    let result;
    try {
      if (fn.name === "end_call") {
        const delayMs = Number(args.delay_ms || callEndDelayMs());
        const allowed = args.caller_requested_end === true;
        result = {
          ending_call: allowed,
          final_message: args.final_message || "",
          instruction: allowed
            ? "Say final_message now in plain language. The call will end automatically after the short delay."
            : "Do not end the call. Ask: Is there anything else I can help you with?"
        };
        result.delay_ms = Number.isFinite(delayMs) && delayMs >= 1000 ? delayMs : callEndDelayMs();
      } else {
        result = makeVoiceFriendlyResult(fn.name, await executeVoiceTool(fn.name, args));
      }
    } catch (error) {
      result = { error: error.message };
    }

    sendJson(deepgramSocket, {
      type: "FunctionCallResponse",
      id: fn.id,
      name: fn.name,
      content: JSON.stringify(result)
    });

    if (shouldEndAfterTool(fn.name, result)) {
      context.scheduleEndCall?.(Number(result.delay_ms || callEndDelayMs()), fn.name);
    }
  }
}

function handleTwilioMediaSocket(twilioSocket) {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) {
    twilioSocket.close(1011, "DEEPGRAM_API_KEY is not configured");
    return;
  }

  const deepgramSocket = new WebSocket(process.env.DEEPGRAM_AGENT_URL || DEEPGRAM_AGENT_URL, ["token", apiKey]);
  let streamSid = null;
  let callSid = null;
  let inboundBuffer = Buffer.alloc(0);
  let isClosed = false;
  let endCallTimer = null;
  const startedAt = Date.now();
  const inboundPacketBytes = audioBufferSizeBytes();
  let lastTwilioEventAt = null;
  let lastDeepgramMessageAt = null;

  function socketReason(reason) {
    return Buffer.isBuffer(reason) ? reason.toString("utf8") : String(reason || "");
  }

  function logVoiceStream(event, extra = {}) {
    console.log("Voice stream:", {
      event,
      callSid,
      streamSid,
      elapsed_ms: Date.now() - startedAt,
      last_twilio_event_ms_ago: lastTwilioEventAt ? Date.now() - lastTwilioEventAt : null,
      last_deepgram_message_ms_ago: lastDeepgramMessageAt ? Date.now() - lastDeepgramMessageAt : null,
      ...extra
    });
  }

  function cleanup(reason = "cleanup") {
    if (isClosed) return;
    isClosed = true;
    clearInterval(keepAlive);
    clearInterval(websocketHeartbeat);
    clearTimeout(endCallTimer);
    logVoiceStream("cleanup", { reason });
    if (deepgramSocket.readyState === WebSocket.OPEN || deepgramSocket.readyState === WebSocket.CONNECTING) {
      deepgramSocket.close();
    }
    if (twilioSocket.readyState === WebSocket.OPEN || twilioSocket.readyState === WebSocket.CONNECTING) {
      twilioSocket.close();
    }
  }

  function scheduleEndCall(delayMs = callEndDelayMs(), toolName = "unknown") {
    clearTimeout(endCallTimer);
    logVoiceStream("scheduled_end_call", { toolName, delay_ms: delayMs });
    endCallTimer = setTimeout(() => {
      cleanup(`scheduled_end_call:${toolName}`);
    }, delayMs);
  }

  const keepAlive = setInterval(() => {
    sendJson(deepgramSocket, { type: "KeepAlive" });
  }, deepgramKeepAliveMs());

  const websocketHeartbeat = setInterval(() => {
    safePing(deepgramSocket);
    safePing(twilioSocket);
  }, websocketPingMs());

  deepgramSocket.on("open", () => {
    logVoiceStream("deepgram_open");
    sendJson(deepgramSocket, buildSettings());
  });

  deepgramSocket.on("message", async (data, isBinary) => {
    lastDeepgramMessageAt = Date.now();
    if (isBinary) {
      if (!streamSid) return;
      const audio = Buffer.isBuffer(data) ? data : Buffer.from(data);
      sendJson(twilioSocket, {
        event: "media",
        streamSid,
        media: { payload: audio.toString("base64") }
      });
      sendJson(twilioSocket, {
        event: "mark",
        streamSid,
        mark: { name: `dg-${Date.now()}` }
      });
      return;
    }

    if (!isJsonText(data, isBinary)) return;
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch (error) {
      console.warn("Deepgram non-JSON message:", data.toString());
      return;
    }

    if (message.type === "UserStartedSpeaking" && streamSid) {
      sendJson(twilioSocket, { event: "clear", streamSid });
    }

    if (message.type === "FunctionCallRequest") {
      await handleFunctionCallRequest(deepgramSocket, message, { scheduleEndCall });
    }

    if (message.type === "Error") {
      console.error("Deepgram agent error:", message);
    }
  });

  deepgramSocket.on("close", (code, reason) => {
    logVoiceStream("deepgram_close", { code, reason: socketReason(reason) });
    cleanup("deepgram_close");
  });
  deepgramSocket.on("error", (error) => {
    console.error("Deepgram websocket error:", error.message);
    cleanup("deepgram_error");
  });

  twilioSocket.on("message", (raw) => {
    lastTwilioEventAt = Date.now();
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch (error) {
      console.warn("Twilio non-JSON message:", raw.toString());
      return;
    }

    if (message.event === "start") {
      streamSid = message.start?.streamSid || message.streamSid || null;
      callSid = message.start?.callSid || message.start?.customParameters?.callSid || callSid;
      logVoiceStream("twilio_start", {
        audio_buffer_chunks: audioBufferChunks(),
        audio_buffer_ms: audioBufferMs()
      });
      return;
    }

    if (message.event === "media" && message.media?.track === "inbound") {
      const chunk = Buffer.from(message.media.payload, "base64");
      inboundBuffer = Buffer.concat([inboundBuffer, chunk]);

      while (inboundBuffer.length >= inboundPacketBytes) {
        const packet = inboundBuffer.subarray(0, inboundPacketBytes);
        inboundBuffer = inboundBuffer.subarray(inboundPacketBytes);
        if (deepgramSocket.readyState === WebSocket.OPEN) {
          deepgramSocket.send(packet);
        }
      }
      return;
    }

    if (message.event === "stop") {
      logVoiceStream("twilio_stop");
      cleanup("twilio_stop");
    }
  });

  twilioSocket.on("close", (code, reason) => {
    logVoiceStream("twilio_close", { code, reason: socketReason(reason) });
    cleanup("twilio_close");
  });
  twilioSocket.on("error", (error) => {
    console.error("Twilio websocket error:", error.message);
    cleanup("twilio_error");
  });
}

function attachTwilioDeepgramBridge(server, path = "/twilio/media") {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname !== path) return;

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", (ws) => {
    handleTwilioMediaSocket(ws);
  });

  return wss;
}

module.exports = {
  attachTwilioDeepgramBridge,
  audioBufferMs,
  audioBufferSizeBytes,
  buildSettings,
  functionDefinitions,
  makeVoiceFriendlyResult,
  shouldEndAfterTool
};
