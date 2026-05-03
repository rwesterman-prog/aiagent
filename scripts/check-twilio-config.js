require("dotenv").config();

const required = [
  ["DEEPGRAM_API_KEY", "Deepgram Voice Agent API key"],
  ["PUBLIC_BASE_URL", "Public HTTPS base URL, usually ngrok while local testing"]
];

const optional = [
  ["DEEPGRAM_AGENT_URL", "Deepgram Voice Agent websocket endpoint", "wss://agent.deepgram.com/v1/agent/converse"],
  ["DEEPGRAM_LISTEN_MODEL", "Deepgram STT model", "nova-3"],
  ["DEEPGRAM_THINK_MODEL", "LLM model used by Deepgram Voice Agent", "gpt-4o-mini"],
  ["DEEPGRAM_SPEAK_MODEL", "Deepgram TTS voice model", "aura-2-thalia-en"],
  ["DEEPGRAM_KEYTERMS_EXTRA", "Additional comma-separated Deepgram keyterms", ""],
  ["OPENAI_API_KEY", "Optional BYO OpenAI API key for the Deepgram think endpoint", ""],
  ["OPENAI_CHAT_COMPLETIONS_URL", "Optional OpenAI-compatible chat completions endpoint", "https://api.openai.com/v1/chat/completions"],
  ["AUDIO_BUFFER_CHUNKS", "Twilio 20ms audio chunks buffered before Deepgram", "8"],
  ["CALL_END_DELAY_MS", "Delay before ending call after explicit goodbye", "6000"]
];

const missing = required.filter(([key]) => !process.env[key]);
const port = process.env.PORT || "5174";
const publicBase = (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/$/, "");

console.log("Twilio/Deepgram local config");
console.log("");
console.log(`Local app:        http://localhost:${port}`);
console.log(`Twilio webhook:  ${publicBase}/twilio/voice`);
console.log(`Media websocket: ${publicBase.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:")}/twilio/media`);
console.log("");

for (const [key, label, fallback] of [...required, ...optional]) {
  const value = process.env[key];
  const display = value ? (key.includes("KEY") ? "set" : value) : fallback ? `(default ${fallback})` : "missing";
  console.log(`${key.padEnd(23)} ${display} - ${label}`);
}

if (missing.length) {
  console.log("");
  console.log("Missing required settings:");
  for (const [key, label] of missing) {
    console.log(`- ${key}: ${label}`);
  }
  process.exitCode = 1;
}
