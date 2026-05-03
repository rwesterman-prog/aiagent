# Twilio and Deepgram Phone Agent Setup

This app now exposes Twilio-compatible phone endpoints:

```text
POST /twilio/voice
WS   /twilio/media
POST /twilio/status
GET  /api/twilio/config
```

## Local Testing Shape

Twilio cannot call `localhost`, so local testing needs a public tunnel.

```powershell
cd "C:\Users\robbi\OneDrive\Desktop\AI AGENT"
npm start
```

In a second terminal:

```powershell
ngrok http 5174
```

Copy the ngrok HTTPS forwarding URL into `.env`:

```env
PUBLIC_BASE_URL=https://your-ngrok-url.ngrok-free.app
DEEPGRAM_API_KEY=your_deepgram_api_key
OPENAI_API_KEY=your_openai_api_key
```

Restart the app after changing `.env`.

If `OPENAI_API_KEY` is set, the app passes it to Deepgram as the authorization header for the OpenAI-compatible chat-completions thinking endpoint. Leave `OPENAI_CHAT_COMPLETIONS_URL` at the default unless your instructor gives you a custom endpoint.

## Twilio Number Configuration

In Twilio Console, open the phone number and set:

```text
A call comes in: Webhook
URL: https://your-ngrok-url.ngrok-free.app/twilio/voice
Method: POST
```

Optional status callback:

```text
https://your-ngrok-url.ngrok-free.app/twilio/status
```

## What The Voice Agent Can Do

Deepgram Voice Agent receives the call audio and can invoke local functions:

- `lookup_current_client`
- `route_current_client_voicemail`
- `check_payer_rule`
- `screen_new_client_for_followup`
- `create_scheduling_followup`
- `create_staff_task`

The phone agent uses payer rules and staff follow-up routing. It does not offer, hold, book, confirm, verify, or look up appointment times by phone.

## Guardrails

- The agent does not verify benefits.
- Medicaid/AHCCCS and Medicare/Medicare Advantage are not accepted and should not schedule.
- Scheduling and appointment-verification requests are routed to staff.
- Current phone behavior does not offer exact appointment times. It creates a staff follow-up task.
- Emergency language must route to crisis instructions and staff escalation.

## Quick Check

Run:

```powershell
npm run twilio:check
```

This prints the webhook and media WebSocket URLs and tells you whether `DEEPGRAM_API_KEY` and `PUBLIC_BASE_URL` are present.
