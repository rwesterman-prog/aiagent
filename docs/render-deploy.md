# Render Deployment

This repo includes `render.yaml` for a Render Blueprint web service.

## Deploy

1. In Render, choose **New > Blueprint**.
2. Connect the GitHub repository.
3. Select this repo and let Render detect `render.yaml`.
4. Before the first deploy, add the secret env vars Render marks as `sync: false`:

```text
DASHBOARD_USERNAME
DASHBOARD_PASSWORD
DEEPGRAM_API_KEY
OPENAI_API_KEY
```

`DASHBOARD_USERNAME` and `DASHBOARD_PASSWORD` are the shared staff login for the dashboard.

`OPENAI_API_KEY` is optional for Deepgram-managed demos, but recommended for student-owned OpenAI usage. When set, the app sends it to Deepgram as the authorization header for the OpenAI-compatible thinking endpoint.

Google Calendar is disabled in the student Blueprint by default. To enable Google Calendar later, set `GOOGLE_CALENDAR_ENABLED=true` and add either `GOOGLE_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS` plus the calendar mapping described in `docs/google-calendar-availability.md`.

## Twilio

After Render deploys, set the Twilio voice webhook to:

```text
https://YOUR-RENDER-SERVICE.onrender.com/twilio/voice
```

The media WebSocket will be:

```text
wss://YOUR-RENDER-SERVICE.onrender.com/twilio/media
```

The app also exposes:

```text
GET /api/health
GET /api/twilio/config
```

## Runtime Data

The Blueprint mounts a 1 GB Render disk at `/var/data` and stores the MVP JSON database at:

```text
/var/data/db.json
```

That keeps test leads/tasks from disappearing on each deploy.

## Compliance Note

Do not send real PHI through this Render deployment unless the compliance/BAA requirements for your practice are confirmed. Use it first as a functional test environment for the phone workflow.
