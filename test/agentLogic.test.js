const test = require("node:test");
const assert = require("node:assert/strict");
const { createSeedData } = require("../src/seedData");
const {
  generateCandidateSlots,
  getIntakeSlotsForProviders,
  isOutsideSchedulingLeadTime,
  resolveSlotById
} = require("../src/calendarService");
const {
  detectUrgency,
  findMatchingProviders,
  getAvailableIntakeSlots,
  hasAvailabilityWindows,
  lookupCurrentClient,
  screenInsurance
} = require("../src/agentLogic");

test("screens accepted payer aliases", () => {
  const data = createSeedData();
  const result = screenInsurance(
    { insurance_name: "BCBS", plan_type: "commercial", state: "AZ" },
    data.payerRules
  );

  assert.equal(result.status, "ACCEPTED");
  assert.equal(result.allow_scheduling, true);
  assert.equal(result.payer_rule_id, "payer_bcbs_commercial");
});

test("excludes Arizona Medicaid and AHCCCS plans", () => {
  const data = createSeedData();
  const result = screenInsurance(
    { insurance_name: "Banner Medicaid", plan_type: "medicaid", state: "AZ" },
    data.payerRules
  );

  assert.equal(result.status, "NOT_ACCEPTED");
  assert.equal(result.allow_scheduling, false);
  assert.equal(result.task_type, "self_pay_callback");
});

test("excludes unknown Medicaid and Medicare plan types", () => {
  const data = createSeedData();
  const medicaid = screenInsurance(
    { insurance_name: "Some local Medicaid plan", plan_type: "medicaid", state: "AZ" },
    data.payerRules
  );
  const medicare = screenInsurance(
    { insurance_name: "Medicare Advantage PPO", plan_type: "medicare", state: "AZ" },
    data.payerRules
  );

  assert.equal(medicaid.status, "NOT_ACCEPTED");
  assert.equal(medicare.status, "NOT_ACCEPTED");
  assert.equal(medicaid.allow_scheduling, false);
  assert.equal(medicare.allow_scheduling, false);
});

test("finds providers and slots only after accepted screen", () => {
  const data = createSeedData();
  const screening = screenInsurance(
    { insurance_name: "Aetna PPO", plan_type: "commercial", state: "AZ" },
    data.payerRules
  );

  const providers = findMatchingProviders(
    {
      service_requested: "psychiatric_evaluation_new_client",
      payer_status: screening.status,
      payer_rule_id: screening.payer_rule_id,
      provider_gender_preference: "female",
      state: "AZ"
    },
    data.providers,
    data.providerPayerRules
  );

  assert.deepEqual(
    providers.map((provider) => provider.id),
    ["prov_kara_masters", "prov_haley_hudson", "prov_jamie_wade"]
  );
  assert.ok(getAvailableIntakeSlots(providers.map((provider) => provider.id), data.slots).length > 0);
});

test("canonical working hours drive automatic scheduling", () => {
  const data = createSeedData();
  const jamie = data.providers.find((provider) => provider.id === "prov_jamie_wade");
  const kara = data.providers.find((provider) => provider.id === "prov_kara_masters");
  const richard = data.providers.find((provider) => provider.id === "prov_richard_lewallen");
  const john = data.providers.find((provider) => provider.id === "prov_john_chondropoulos");
  const haley = data.providers.find((provider) => provider.id === "prov_haley_hudson");

  assert.deepEqual(jamie.availability_windows, {
    monday: [{ start: "08:00", end: "20:00" }],
    tuesday: [{ start: "08:00", end: "20:00" }],
    wednesday: [{ start: "08:00", end: "20:00" }]
  });
  assert.deepEqual(kara.availability_windows, {
    monday: [
      { start: "10:00", end: "14:00" },
      { start: "16:00", end: "21:00" }
    ]
  });
  assert.deepEqual(richard.availability_windows, {
    tuesday: [{ start: "09:00", end: "12:00" }]
  });
  assert.deepEqual(john.availability_windows, {
    wednesday: [{ start: "16:00", end: "20:00" }],
    thursday: [{ start: "16:00", end: "20:00" }]
  });
  assert.deepEqual(haley.availability_windows, {
    thursday: [{ start: "13:00", end: "17:00" }]
  });
});

test("providers without canonical hours are excluded from automatic scheduling", () => {
  const data = createSeedData();
  const screening = screenInsurance(
    { insurance_name: "Aetna PPO", plan_type: "commercial", state: "AZ" },
    data.payerRules
  );
  const robert = data.providers.find((provider) => provider.id === "prov_robert_westerman");
  const ernest = data.providers.find((provider) => provider.id === "prov_ernest_mall");
  const tammy = data.providers.find((provider) => provider.id === "prov_tammy_hostetler");

  assert.equal(robert.new_client_slots_available, false);
  assert.equal(hasAvailabilityWindows(robert), false);
  assert.equal(generateCandidateSlots(robert, 14).length, 0);
  assert.equal(data.slots.some((slot) => slot.provider_id === "prov_robert_westerman" && slot.available), false);
  assert.equal(ernest.new_client_slots_available, false);
  assert.equal(hasAvailabilityWindows(ernest), false);
  assert.equal(tammy.new_client_slots_available, false);
  assert.equal(hasAvailabilityWindows(tammy), false);

  const providers = findMatchingProviders(
    {
      service_requested: "psychiatric_evaluation_new_client",
      payer_status: screening.status,
      payer_rule_id: screening.payer_rule_id,
      provider_gender_preference: "no_preference",
      state: "AZ"
    },
    data.providers,
    data.providerPayerRules
  );

  assert.equal(providers.some((provider) => provider.id === "prov_robert_westerman"), false);
  assert.equal(providers.some((provider) => provider.id === "prov_ernest_mall"), false);
  assert.equal(providers.some((provider) => provider.id === "prov_tammy_hostetler"), false);
});

test("providers without explicit availability windows cannot generate automatic slots", () => {
  const provider = {
    id: "prov_no_windows",
    name: "No Windows",
    time_zone: "America/Phoenix",
    new_client_slots_available: true
  };

  assert.equal(generateCandidateSlots(provider, 14).length, 0);
});

test("disabled provider slot ids cannot be booked later", async () => {
  const data = createSeedData();
  const start = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const end = new Date(Date.now() + 73 * 60 * 60 * 1000).toISOString();
  const slotId = `gcal_${Buffer.from(
    JSON.stringify({
      provider_id: "prov_robert_westerman",
      start,
      end,
      type: "new_client_intake"
    })
  ).toString("base64url")}`;

  assert.equal(await resolveSlotById(slotId, data), null);
});

test("lookup current client by phone", () => {
  const data = createSeedData();
  const client = lookupCurrentClient({ phone: "(602) 555-0191" }, data.currentClients);
  assert.equal(client.id, "client_001");
});

test("detects emergency escalation language", () => {
  const result = detectUrgency("The caller says they cannot stay safe tonight.");
  assert.equal(result.urgency, "emergency");
  assert.equal(result.route, "human_escalation");
  assert.match(result.message, /911/);
});

test("calendar slots exclude appointments inside 24 hours", async () => {
  const previousGoogleEnabled = process.env.GOOGLE_CALENDAR_ENABLED;
  const previousLeadHours = process.env.MIN_SCHEDULING_LEAD_HOURS;
  process.env.GOOGLE_CALENDAR_ENABLED = "false";
  process.env.MIN_SCHEDULING_LEAD_HOURS = "24";

  try {
    const soonStart = new Date(Date.now() + 12 * 60 * 60 * 1000);
    const laterStart = new Date(Date.now() + 30 * 60 * 60 * 1000);
    const data = {
      providers: [
        {
          id: "prov_test",
          name: "Test Provider",
          accepts_new_clients: true,
          new_client_slots_available: true,
          availability_windows: {
            monday: [{ start: "09:00", end: "17:00" }]
          }
        }
      ],
      slots: [
        {
          id: "slot_soon",
          provider_id: "prov_test",
          start: soonStart.toISOString(),
          end: new Date(soonStart.getTime() + 60 * 60 * 1000).toISOString(),
          type: "new_client_intake",
          available: true
        },
        {
          id: "slot_later",
          provider_id: "prov_test",
          start: laterStart.toISOString(),
          end: new Date(laterStart.getTime() + 60 * 60 * 1000).toISOString(),
          type: "new_client_intake",
          available: true
        }
      ]
    };

    assert.equal(isOutsideSchedulingLeadTime(data.slots[0]), false);
    assert.equal(isOutsideSchedulingLeadTime(data.slots[1]), true);

    const slots = await getIntakeSlotsForProviders(["prov_test"], data, { limit: 2 });
    assert.deepEqual(
      slots.map((slot) => slot.id),
      ["slot_later"]
    );
  } finally {
    if (previousGoogleEnabled === undefined) {
      delete process.env.GOOGLE_CALENDAR_ENABLED;
    } else {
      process.env.GOOGLE_CALENDAR_ENABLED = previousGoogleEnabled;
    }

    if (previousLeadHours === undefined) {
      delete process.env.MIN_SCHEDULING_LEAD_HOURS;
    } else {
      process.env.MIN_SCHEDULING_LEAD_HOURS = previousLeadHours;
    }
  }
});

test("generated calendar slots use the practice time zone instead of server UTC", () => {
  const previousTimeZone = process.env.PRACTICE_TIME_ZONE;
  const previousLeadHours = process.env.MIN_SCHEDULING_LEAD_HOURS;
  process.env.PRACTICE_TIME_ZONE = "America/Phoenix";
  process.env.MIN_SCHEDULING_LEAD_HOURS = "1";

  try {
    const provider = {
      id: "prov_tz",
      name: "Timezone Test",
      time_zone: "America/Phoenix",
      accepts_new_clients: true,
      new_client_slots_available: true,
      intake_slot_minutes: 60,
      availability_windows: {
        monday: [{ start: "09:00", end: "10:00" }]
      }
    };

    const slots = generateCandidateSlots(provider, 2, {
      now: "2026-05-03T18:00:00.000Z"
    });

    assert.equal(slots.length, 1);
    assert.equal(slots[0].start, "2026-05-04T16:00:00.000Z");
    assert.equal(slots[0].end, "2026-05-04T17:00:00.000Z");
  } finally {
    if (previousTimeZone === undefined) {
      delete process.env.PRACTICE_TIME_ZONE;
    } else {
      process.env.PRACTICE_TIME_ZONE = previousTimeZone;
    }

    if (previousLeadHours === undefined) {
      delete process.env.MIN_SCHEDULING_LEAD_HOURS;
    } else {
      process.env.MIN_SCHEDULING_LEAD_HOURS = previousLeadHours;
    }
  }
});
