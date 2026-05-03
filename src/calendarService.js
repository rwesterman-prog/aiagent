const { google } = require("googleapis");

const FREE_BUSY_SCOPE = "https://www.googleapis.com/auth/calendar.freebusy";
const READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DEFAULT_TIME_ZONE = "America/Phoenix";

function boolEnv(name) {
  return String(process.env[name] || "").toLowerCase() === "true";
}

function minimumSchedulingLeadHours() {
  const parsed = Number(process.env.MIN_SCHEDULING_LEAD_HOURS || 24);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24;
}

function minimumBookableStart(now = new Date()) {
  return minutesFrom(now, minimumSchedulingLeadHours() * 60);
}

function isOutsideSchedulingLeadTime(slot, now = new Date()) {
  return new Date(slot.start) >= minimumBookableStart(now);
}

function getAvailabilityMode() {
  if (!boolEnv("GOOGLE_CALENDAR_ENABLED")) return "demo_slots";
  if (!hasGoogleCredentials()) return "demo_slots_missing_google_credentials";
  return "google_calendar";
}

function calendarIdForProvider(provider) {
  return process.env.GOOGLE_SHARED_CALENDAR_ID || provider.calendar_id;
}

function hasGoogleCredentials() {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS);
}

function parseServiceAccountJson() {
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) return null;
  const parsed = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  if (parsed.private_key) {
    parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  }
  return parsed;
}

function getCalendarClient() {
  const scopes = [FREE_BUSY_SCOPE, READONLY_SCOPE];
  const credentials = parseServiceAccountJson();
  const auth = credentials
    ? new google.auth.GoogleAuth({ credentials, scopes })
    : new google.auth.GoogleAuth({ scopes });

  return google.calendar({ version: "v3", auth });
}

function defaultWindow() {
  return {
    monday: [{ start: "09:00", end: "17:00" }],
    tuesday: [{ start: "09:00", end: "17:00" }],
    wednesday: [{ start: "09:00", end: "17:00" }],
    thursday: [{ start: "09:00", end: "17:00" }],
    friday: [{ start: "09:00", end: "15:00" }]
  };
}

function hasAvailabilityWindows(provider) {
  return Object.values(provider.availability_windows || {}).some((windows) => Array.isArray(windows) && windows.length > 0);
}

function providerAllowsGeneratedSlot(provider, type = "new_client_intake") {
  if (!provider || !hasAvailabilityWindows(provider)) return false;
  if (type === "new_client_intake" && (!provider.accepts_new_clients || !provider.new_client_slots_available)) return false;
  return true;
}

function practiceTimeZone(provider) {
  return provider?.time_zone || process.env.PRACTICE_TIME_ZONE || DEFAULT_TIME_ZONE;
}

function timeZoneParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);

  return parts.reduce((acc, part) => {
    if (part.type !== "literal") acc[part.type] = Number(part.value);
    return acc;
  }, {});
}

function timeZoneOffsetMs(date, timeZone) {
  const parts = timeZoneParts(date, timeZone);
  const localAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return localAsUtc - date.getTime();
}

function civilDateInTimeZone(date, timeZone) {
  const parts = timeZoneParts(date, timeZone);
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day
  };
}

function addCivilDays(civilDate, days) {
  const date = new Date(Date.UTC(civilDate.year, civilDate.month - 1, civilDate.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate()
  };
}

function civilDateWeekday(civilDate) {
  return new Date(Date.UTC(civilDate.year, civilDate.month - 1, civilDate.day)).getUTCDay();
}

function localDateAt(civilDate, time, timeZone = process.env.PRACTICE_TIME_ZONE || DEFAULT_TIME_ZONE) {
  const [hour, minute] = time.split(":").map(Number);
  const localAsUtc = new Date(Date.UTC(civilDate.year, civilDate.month - 1, civilDate.day, hour, minute || 0, 0));
  const firstOffset = timeZoneOffsetMs(localAsUtc, timeZone);
  let utc = new Date(localAsUtc.getTime() - firstOffset);
  const secondOffset = timeZoneOffsetMs(utc, timeZone);
  if (secondOffset !== firstOffset) {
    utc = new Date(localAsUtc.getTime() - secondOffset);
  }
  return utc;
}

function minutesFrom(value, minutes) {
  const copy = new Date(value);
  copy.setMinutes(copy.getMinutes() + minutes);
  return copy;
}

function daysFrom(value, days) {
  const copy = new Date(value);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function personMatchesFirstAndLastInitial(text, firstName, lastInitial) {
  const first = normalizeSearchText(firstName).split(" ").filter(Boolean)[0];
  const initial = normalizeSearchText(lastInitial).charAt(0);
  if (!first || !initial) return false;

  const tokens = normalizeSearchText(text).split(" ").filter(Boolean);
  return tokens.some((token, index) => {
    const next = tokens[index + 1] || "";
    const previous = tokens[index - 1] || "";
    return (
      (token === first && next.startsWith(initial)) ||
      (token.startsWith(initial) && next === first) ||
      (token === first && previous.startsWith(initial))
    );
  });
}

function calendarEventSearchText(event) {
  const attendeeText = (event.attendees || [])
    .map((attendee) => [attendee.displayName, attendee.email].filter(Boolean).join(" "))
    .join(" ");
  return [event.summary, event.description, event.location, attendeeText].filter(Boolean).join(" ");
}

function eventStartIso(event) {
  return event.start?.dateTime || event.start?.date || "";
}

function eventEndIso(event) {
  return event.end?.dateTime || event.end?.date || "";
}

function compactCalendarEvent(event, calendarId) {
  return {
    id: event.id,
    calendar_id: calendarId,
    summary: event.summary || "",
    start: eventStartIso(event),
    end: eventEndIso(event),
    status: event.status || ""
  };
}

function generateCandidateSlots(provider, days = 14, options = {}) {
  const type = options.type || "new_client_intake";
  if (!providerAllowsGeneratedSlot(provider, type)) return [];
  const windows = provider.availability_windows || {};
  const slotMinutes = Number(options.slotMinutes || provider.intake_slot_minutes || process.env.DEFAULT_INTAKE_SLOT_MINUTES || 60);
  const timeZone = practiceTimeZone(provider);
  const now = options.now ? new Date(options.now) : new Date();
  const earliest = minimumBookableStart(now);
  const today = civilDateInTimeZone(now, timeZone);

  const slots = [];
  for (let index = 0; index < days; index += 1) {
    const civilDate = addCivilDays(today, index);
    const dayName = DAY_NAMES[civilDateWeekday(civilDate)];
    const dayWindows = windows[dayName] || [];

    for (const window of dayWindows) {
      let start = localDateAt(civilDate, window.start, timeZone);
      const windowEnd = localDateAt(civilDate, window.end, timeZone);

      while (minutesFrom(start, slotMinutes) <= windowEnd) {
        const end = minutesFrom(start, slotMinutes);
        if (start >= earliest) {
          slots.push({
            id: buildGoogleSlotId(provider.id, start.toISOString(), end.toISOString(), type),
            provider_id: provider.id,
            provider_name: provider.name,
            calendar_id: calendarIdForProvider(provider),
            start: start.toISOString(),
            end: end.toISOString(),
            type,
            available: true,
            source: "google_calendar"
          });
        }
        start = minutesFrom(start, slotMinutes);
      }
    }
  }

  return slots;
}

function overlaps(slot, busy) {
  const start = new Date(slot.start);
  const end = new Date(slot.end);
  const busyStart = new Date(busy.start);
  const busyEnd = new Date(busy.end);
  return start < busyEnd && end > busyStart;
}

function buildGoogleSlotId(providerId, start, end, type = "new_client_intake") {
  const encoded = Buffer.from(JSON.stringify({ provider_id: providerId, start, end, type })).toString("base64url");
  return `gcal_${encoded}`;
}

function parseGoogleSlotId(slotId) {
  if (!String(slotId || "").startsWith("gcal_")) return null;
  try {
    return JSON.parse(Buffer.from(slotId.slice(5), "base64url").toString("utf8"));
  } catch (error) {
    return null;
  }
}

function localSlots(providerIds, data, limit, options = {}) {
  const type = options.type || "new_client_intake";
  const requestedSlotMinutes = Number(options.slotMinutes || 0);

  if (requestedSlotMinutes && requestedSlotMinutes !== Number(process.env.DEFAULT_INTAKE_SLOT_MINUTES || 60)) {
    const providers = data.providers.filter((provider) => providerIds.includes(provider.id) && providerAllowsGeneratedSlot(provider, type));
    const candidates = providers.flatMap((provider) =>
      generateCandidateSlots(provider, Number(options.days || 14), {
        slotMinutes: requestedSlotMinutes,
        type
      }).map((slot) => ({ ...slot, source: "demo_slots" }))
    );
    return candidates
      .filter((slot) => {
        const busyAppointments = data.appointments || [];
        return !busyAppointments.some((appointment) => overlaps(slot, appointment));
      })
      .sort((a, b) => new Date(a.start) - new Date(b.start))
      .slice(0, limit);
  }

  const idSet = new Set(providerIds);
  return data.slots
    .filter((slot) => {
      const provider = data.providers.find((item) => item.id === slot.provider_id);
      return (
        slot.available &&
        slot.type === type &&
        idSet.has(slot.provider_id) &&
        providerAllowsGeneratedSlot(provider, type) &&
        isOutsideSchedulingLeadTime(slot)
      );
    })
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .slice(0, limit)
    .map((slot) => {
      const provider = data.providers.find((item) => item.id === slot.provider_id);
      return {
        ...slot,
        provider_name: provider?.name || "Unknown provider",
        source: "demo_slots"
      };
    });
}

async function getIntakeSlotsForProviders(providerIds, data, options = {}) {
  const limit = Number(options.limit || 6);
  const type = options.type || "new_client_intake";
  const slotMinutes = Number(options.slotMinutes || 0) || undefined;
  if (getAvailabilityMode() !== "google_calendar") {
    return localSlots(providerIds, data, limit, { ...options, type, slotMinutes });
  }

  const providers = data.providers.filter(
    (provider) => providerIds.includes(provider.id) && calendarIdForProvider(provider) && providerAllowsGeneratedSlot(provider, type)
  );
  if (!providers.length) return [];

  const candidates = providers.flatMap((provider) =>
    generateCandidateSlots(provider, Number(options.days || 14), { slotMinutes, type })
  );
  if (!candidates.length) return [];

  const timeMin = candidates.reduce((min, slot) => (new Date(slot.start) < new Date(min) ? slot.start : min), candidates[0].start);
  const timeMax = candidates.reduce((max, slot) => (new Date(slot.end) > new Date(max) ? slot.end : max), candidates[0].end);
  const calendarIds = [...new Set(providers.map((provider) => calendarIdForProvider(provider)))];

  const calendar = getCalendarClient(false);
  const response = await calendar.freebusy.query({
    requestBody: {
      timeMin,
      timeMax,
      timeZone: process.env.PRACTICE_TIME_ZONE || "America/Phoenix",
      items: calendarIds.map((id) => ({ id }))
    }
  });

  const calendars = response.data.calendars || {};
  return candidates
    .filter((slot) => {
      const calendarInfo = calendars[slot.calendar_id] || {};
      if (calendarInfo.errors?.length) return false;
      return !(calendarInfo.busy || []).some((busy) => overlaps(slot, busy));
    })
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .slice(0, limit);
}

async function resolveSlotById(slotId, data) {
  const googleSlot = parseGoogleSlotId(slotId);
  if (googleSlot) {
    const provider = data.providers.find((item) => item.id === googleSlot.provider_id);
    if (!provider) return null;
    const slotType = googleSlot.type || "new_client_intake";
    if (!providerAllowsGeneratedSlot(provider, slotType)) return null;
    if (!isOutsideSchedulingLeadTime({ start: googleSlot.start })) return null;
    return {
      id: slotId,
      provider_id: provider.id,
      provider_name: provider.name,
      calendar_id: calendarIdForProvider(provider),
      start: googleSlot.start,
      end: googleSlot.end,
      type: slotType,
      available: true,
      source: "google_calendar"
    };
  }

  const slot = data.slots.find((item) => item.id === slotId);
  if (!slot) return null;
  if (!isOutsideSchedulingLeadTime(slot)) return null;
  const provider = data.providers.find((item) => item.id === slot.provider_id);
  return {
    ...slot,
    provider_name: provider?.name || "Unknown provider",
    source: "demo_slots"
  };
}

async function verifyGoogleSlotStillFree(slot) {
  if (slot.source !== "google_calendar") return true;
  if (getAvailabilityMode() !== "google_calendar") return false;
  if (!isOutsideSchedulingLeadTime(slot)) return false;

  const calendar = getCalendarClient(false);
  const response = await calendar.freebusy.query({
    requestBody: {
      timeMin: slot.start,
      timeMax: slot.end,
      timeZone: process.env.PRACTICE_TIME_ZONE || "America/Phoenix",
      items: [{ id: slot.calendar_id }]
    }
  });

  const calendarInfo = response.data.calendars?.[slot.calendar_id] || {};
  if (calendarInfo.errors?.length) return false;
  return !(calendarInfo.busy || []).some((busy) => overlaps(slot, busy));
}

async function listCalendarEvents(calendar, calendarId, timeMin, timeMax) {
  const items = [];
  let pageToken = null;

  do {
    const response = await calendar.events.list({
      calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      showDeleted: false,
      maxResults: 2500,
      pageToken
    });
    items.push(...(response.data.items || []));
    pageToken = response.data.nextPageToken || null;
  } while (pageToken);

  return items;
}

async function findCalendarAppointmentsByName({ first_name, firstName, last_initial, lastInitial, days = 60, calendarIds = [] }) {
  if (getAvailabilityMode() !== "google_calendar") {
    return {
      source: getAvailabilityMode(),
      calendar_available: false,
      appointments: []
    };
  }

  const first = first_name || firstName || "";
  const initial = last_initial || lastInitial || "";
  const ids = process.env.GOOGLE_SHARED_CALENDAR_ID
    ? [process.env.GOOGLE_SHARED_CALENDAR_ID]
    : [...new Set(calendarIds.filter(Boolean))];
  if (!ids.length) {
    return {
      source: "google_calendar",
      calendar_available: false,
      error: "No calendar IDs are configured",
      appointments: []
    };
  }

  const timeMin = new Date().toISOString();
  const timeMax = daysFrom(new Date(), Number(days || 60)).toISOString();
  const calendar = getCalendarClient(false);
  const appointments = [];
  const errors = [];

  for (const calendarId of ids) {
    let events = [];
    try {
      events = await listCalendarEvents(calendar, calendarId, timeMin, timeMax);
    } catch (error) {
      errors.push({ calendar_id: calendarId, message: error.message, code: error.code || null });
      continue;
    }
    appointments.push(
      ...events
        .filter((event) => eventStartIso(event))
        .filter((event) => personMatchesFirstAndLastInitial(calendarEventSearchText(event), first, initial))
        .map((event) => compactCalendarEvent(event, calendarId))
    );
  }

  appointments.sort((a, b) => new Date(a.start) - new Date(b.start));
  return {
    source: "google_calendar",
    calendar_available: errors.length < ids.length,
    searched_days: Number(days || 60),
    errors,
    appointments
  };
}

module.exports = {
  addCivilDays,
  calendarIdForProvider,
  civilDateInTimeZone,
  civilDateWeekday,
  findCalendarAppointmentsByName,
  generateCandidateSlots,
  getAvailabilityMode,
  getIntakeSlotsForProviders,
  hasAvailabilityWindows,
  isOutsideSchedulingLeadTime,
  localDateAt,
  parseGoogleSlotId,
  personMatchesFirstAndLastInitial,
  providerAllowsGeneratedSlot,
  resolveSlotById,
  verifyGoogleSlotStillFree
};
