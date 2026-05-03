# Instructor Packaging Guide

The recommended handoff is a GitHub template repository plus the included Render Blueprint. Students fork the template, create their own Render/OpenAI/Twilio/Deepgram accounts, and enter their own secrets.

## Before Publishing

Confirm these files stay out of the student package:

```text
.env
CALENDAR.json
data/
node_modules/
tools/ngrok/
.aws/
.tunnel.*
```

The tracked `render.yaml` is student-safe by default: Google Calendar is off, the real shared calendar ID is not included, and students must provide their own `DEEPGRAM_API_KEY` and `OPENAI_API_KEY`.

## Recommended Class Flow

1. Push this repo to a clean GitHub repository.
2. Mark that repository as a template repository.
3. Give students the GitHub template link and `STUDENT_SETUP.md`.
4. Have students deploy through Render Blueprint.
5. Have students verify `/api/health`, `/api/twilio/config`, then place one test call through Twilio.

## ZIP Package Option

Use a git archive so ignored local files and credentials are excluded.

```powershell
npm test
npm run package:student
```

This creates:

```text
practice-intake-agent-student.zip
```

The packaging script requires a clean committed tree because `git archive` packages the current `HEAD`.

## Student-Owned Services

Students need:

```text
DASHBOARD_USERNAME
DASHBOARD_PASSWORD
DEEPGRAM_API_KEY
OPENAI_API_KEY
Twilio voice phone number
```

Twilio Account SID and Auth Token are not stored in this app for inbound calls. Students configure their Twilio number's webhook URL in the Twilio Console.

## Compliance Boundary

This is a teaching/demo deployment. Students should not enter real patient data, real PHI, or live clinical operational data unless the deployment path has been reviewed for the relevant privacy, security, and BAA requirements.
