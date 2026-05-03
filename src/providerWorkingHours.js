const CANONICAL_PROVIDER_WORKING_HOURS = {
  prov_jamie_wade: {
    monday: [{ start: "08:00", end: "20:00" }],
    tuesday: [{ start: "08:00", end: "20:00" }],
    wednesday: [{ start: "08:00", end: "20:00" }]
  },
  prov_kara_masters: {
    monday: [
      { start: "10:00", end: "14:00" },
      { start: "16:00", end: "21:00" }
    ]
  },
  prov_richard_lewallen: {
    tuesday: [{ start: "09:00", end: "12:00" }]
  },
  prov_john_chondropoulos: {
    wednesday: [{ start: "16:00", end: "20:00" }],
    thursday: [{ start: "16:00", end: "20:00" }]
  },
  prov_haley_hudson: {
    thursday: [{ start: "13:00", end: "17:00" }]
  }
};

function cloneWorkingHours(windows = {}) {
  return Object.fromEntries(
    Object.entries(windows).map(([day, ranges]) => [
      day,
      ranges.map((range) => ({ ...range }))
    ])
  );
}

function hasWorkingHours(windows = {}) {
  return Object.values(windows).some((ranges) => Array.isArray(ranges) && ranges.length > 0);
}

function canonicalWorkingHoursForProvider(providerId) {
  return cloneWorkingHours(CANONICAL_PROVIDER_WORKING_HOURS[providerId] || {});
}

function applyCanonicalProviderWorkingHours(data) {
  const enabledProviderIds = new Set(Object.keys(CANONICAL_PROVIDER_WORKING_HOURS));

  for (const provider of data.providers || []) {
    provider.availability_windows = canonicalWorkingHoursForProvider(provider.id);
    provider.new_client_slots_available = enabledProviderIds.has(provider.id);
  }

  return data;
}

module.exports = {
  CANONICAL_PROVIDER_WORKING_HOURS,
  applyCanonicalProviderWorkingHours,
  canonicalWorkingHoursForProvider,
  cloneWorkingHours,
  hasWorkingHours
};
