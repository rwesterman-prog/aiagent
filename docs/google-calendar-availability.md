# Google Calendar Availability Integration

This MVP treats Google Calendar as a read-only availability reference and SimplePractice as the staff-confirmed clinical system of record.

The intended setup is:

1. Provider keeps SimplePractice synced or mirrored to Google Calendar.
2. This app reads either one shared Google calendar or provider-specific Google calendars with Calendar FreeBusy.
3. The app can infer staff-side availability from configured provider windows and busy blocks.
4. The phone agent does not offer, hold, book, confirm, verify, or look up appointment times.
5. Staff reviews the work queue, verifies benefits, and confirms or updates appointments in SimplePractice.

## Why This Works

SimplePractice does not provide a public scheduling API for this workflow. Google Calendar gives the app a practical backward integration: it can see whether a provider is busy without needing patient details from SimplePractice.

This app uses:

- Google Calendar FreeBusy to check busy blocks.
- Local JSON storage for leads, existing-patient requests, staff tasks, and intake packet queue records.

Official references:

- FreeBusy query: https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query

## Credentials

Create a Google Cloud service account, enable the Google Calendar API, and share each provider calendar with the service account email.

For read-only availability:

```text
https://www.googleapis.com/auth/calendar.freebusy
```

Set one credential option in `.env` or your hosting environment:

```powershell
GOOGLE_CALENDAR_ENABLED=true
GOOGLE_APPLICATION_CREDENTIALS=C:\path\to\service-account.json
```

or:

```powershell
GOOGLE_CALENDAR_ENABLED=true
GOOGLE_SERVICE_ACCOUNT_JSON={...}
```

## Provider Mapping

If all provider availability appears on one synced calendar, set:

```powershell
GOOGLE_SHARED_CALENDAR_ID=intake-calendar@example.com
```

When this is set, the app uses that one calendar for FreeBusy checks while still matching the requested service, client state, and provider-payer rules inside the app.

Each provider in `src/seedData.js` has:

- `calendar_id`
- `time_zone`
- `intake_slot_minutes`
- `availability_windows`

Example:

```js
{
  id: "prov_avery",
  name: "Avery Morgan, PMHNP",
  calendar_id: "avery@example.com",
  time_zone: "America/Phoenix",
  intake_slot_minutes: 60,
  availability_windows: {
    monday: [{ start: "09:00", end: "15:00" }],
    thursday: [{ start: "09:00", end: "15:00" }]
  }
}
```

Use the provider's Google calendar ID. For a normal user calendar, that is often the email address. For a secondary calendar, copy the calendar ID from Google Calendar settings.

## Operational Guardrail

The phone agent does not create appointment holds. Staff uses the dashboard queue to decide what to verify, call back, and enter or confirm in SimplePractice.
