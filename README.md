# Practice Intake Agent MVP

This is a local MVP for a psychiatric practice intake assistant. It does not verify insurance benefits or appointment times by phone. It screens payer names against an editable rules table, routes current clients, queues staff follow-up, and creates staff tasks.

## Run It

```powershell
npm install
npm start
```

Open:

```text
http://localhost:5174
```

## What Is Built

- New-client intake flow with name, phone, email, state, insurance name, plan type, and service.
- New-client appointment option is configured as psychiatric evaluation for new client.
- New-client screening asks client state and only matches providers licensed for that state.
- Payer rules table with `accepted`, `maybe`, `not_accepted`, and `staff_review` outcomes.
- Provider matching by service, state, new-client availability, and provider-payer rules.
- Optional Google Calendar FreeBusy availability source for staff-side availability review.
- Phone agent does not offer, hold, book, confirm, or verify appointments.
- Current-client routing with lookup by phone or name.
- Emergency language detection that routes to escalation and returns crisis instructions.
- API endpoints shaped like future Twilio, Deepgram, or LLM tool calls.
- JSON-backed storage in `data/db.json`.

## Important Boundary

The assistant only determines whether a plan is generally on the practice's accepted list. It does not verify active coverage, benefits, deductible, copay, authorization, or network status.

The default demo rules are configured as not accepting Medicaid/AHCCCS, Medicare, Medicare Advantage, or related public-program plans. Those callers are routed to self-pay options or staff callback, not scheduling. Replace the demo payer rules before using the app for a real practice workflow.

## Google Calendar Availability

The app runs with seeded demo slots by default. To use Google Calendar as the availability source, copy `.env.example` to `.env`, set `GOOGLE_CALENDAR_ENABLED=true`, and provide either `GOOGLE_APPLICATION_CREDENTIALS` or `GOOGLE_SERVICE_ACCOUNT_JSON`.

Each provider has a `calendar_id` and working-hours windows. Share the master or provider calendar with the service account email.

More detail is in `docs/google-calendar-availability.md`.

## Replace Demo Data

Use the Payer Rules screen to replace the sample payer list with the real one. Seed data lives in `src/seedData.js`, and runtime data is stored in `data/db.json`.

If you want a fresh seed again:

```powershell
Remove-Item .\data\db.json
npm start
```

or click `Reset Demo Data` in the app.

## API Shape

Useful endpoints:

```text
GET  /api/health
GET  /api/bootstrap
POST /api/intake/new-client/screen
POST /api/intake/book
POST /api/current-client/route
POST /api/voice-tools/check_payer_rule
POST /api/voice-tools/find_matching_providers
POST /api/voice-tools/screen_new_client_for_followup
POST /api/voice-tools/lookup_current_client
POST /api/voice-tools/route_current_client_voicemail
```

The production integrations can replace the mocked `messages` records with SimplePractice, Twilio SMS, or email delivery calls.

## Twilio / Deepgram Phone Agent

Phone-agent setup is documented in `docs/twilio-deepgram-setup.md`.

The local app exposes:

```text
POST /twilio/voice
WS   /twilio/media
GET  /api/twilio/config
```

For local Twilio testing, run ngrok, set `PUBLIC_BASE_URL` and `DEEPGRAM_API_KEY` in `.env`, restart the app, then point the Twilio phone number voice webhook to `/twilio/voice`.

## Render Deployment

Render deployment notes are in `docs/render-deploy.md`.

This repo includes:

- `render.yaml` for a Render Blueprint web service.
- A Render disk mounted at `/var/data` for the MVP JSON database.

Connect the GitHub repo to Render as a Blueprint, then add the secret environment values Render requests. Code can live in GitHub; PHI, API keys, service account JSON, and runtime data must stay out of Git.

## Student / Class Handoff

For student deployments, use `STUDENT_SETUP.md`.

For instructor packaging options, use `docs/instructor-packaging.md`.

Each student should use their own Render, Deepgram, OpenAI, and Twilio accounts. Google Calendar is disabled in the student Render Blueprint by default so the app can run with demo availability first.
