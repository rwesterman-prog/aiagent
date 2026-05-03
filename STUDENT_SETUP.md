# Student Setup Guide

This app is a teaching template for a practice intake and phone-agent workflow. Each student should deploy their own copy and use their own service accounts.

Do not use real patient information in a student deployment. Treat Render, Twilio, Deepgram, and OpenAI accounts as student-owned demo infrastructure unless a real compliance review and BAA path is in place.

## Accounts You Need

- GitHub account for your copy of the code.
- Render account for hosting the web app.
- Deepgram account and API key for the voice agent websocket.
- OpenAI account and API key for the LLM used by the voice agent.
- Twilio account with one voice-capable phone number.

## Deploy On Render

1. Fork or copy the class repository into your own GitHub account.
2. In Render, create a new Blueprint from your GitHub repo.
3. Let Render read `render.yaml`.
4. Add the secret environment variables Render asks for:

```text
DASHBOARD_USERNAME
DASHBOARD_PASSWORD
DEEPGRAM_API_KEY
OPENAI_API_KEY
```

5. Deploy the service.
6. Open the health check in your browser:

```text
https://YOUR-RENDER-SERVICE.onrender.com/api/health
```

You should see JSON with `"ok": true`.

## Configure Twilio

In Twilio Console, open your purchased phone number and set the voice webhook:

```text
A call comes in: Webhook
URL: https://YOUR-RENDER-SERVICE.onrender.com/twilio/voice
Method: POST
```

Optional status callback:

```text
https://YOUR-RENDER-SERVICE.onrender.com/twilio/status
```

Check the generated URLs from your deployed app:

```text
https://YOUR-RENDER-SERVICE.onrender.com/api/twilio/config
```

`deepgram_configured` should be `true`.

## Configure OpenAI And Deepgram

The app connects to Deepgram's Voice Agent endpoint with `DEEPGRAM_API_KEY`.

When `OPENAI_API_KEY` is set, the app sends that key to Deepgram as the authorization header for the OpenAI-compatible chat-completions thinking endpoint:

```text
OPENAI_CHAT_COMPLETIONS_URL=https://api.openai.com/v1/chat/completions
DEEPGRAM_THINK_MODEL=gpt-4o-mini
```

For class projects, keep the default model unless your instructor tells you to change it.

## Local Testing

Install Node.js 18 or newer, then run:

```powershell
npm install
Copy-Item .env.example .env
npm test
npm start
```

Open:

```text
http://localhost:5174
```

For local Twilio testing, use ngrok or another public tunnel and set `PUBLIC_BASE_URL` in `.env`. Hosted Render deployments usually do not need `PUBLIC_BASE_URL`.

## Customize Your Demo

- Change `PRACTICE_NAME`, `ASSISTANT_NAME`, `PRACTICE_PHONE`, and the practice location fields in Render or `.env`.
- Use the Payer Rules screen to edit accepted and excluded insurance rules.
- Edit `src/seedData.js` if you need different default providers, states, schedules, or demo current clients.
- Use `VOICE_AGENT_GREETING` or `VOICE_AGENT_PROMPT` only if you need to override the full phone script.

## Troubleshooting

- If Twilio says the app is not fully configured, check `DEEPGRAM_API_KEY`.
- If `/api/twilio/config` shows the wrong URL locally, set `PUBLIC_BASE_URL` to your tunnel URL and restart the app.
- If the call connects and then fails when the agent thinks, check `OPENAI_API_KEY`, OpenAI billing, and `OPENAI_CHAT_COMPLETIONS_URL`.
- If Render redeploys and your dashboard data disappears, confirm the Render disk is attached and `DATA_FILE=/var/data/db.json`.
