const crypto = require("crypto");
const { CANONICAL_PROVIDER_WORKING_HOURS, canonicalWorkingHoursForProvider, hasWorkingHours } = require("./providerWorkingHours");
const {
  addCivilDays,
  civilDateInTimeZone,
  civilDateWeekday,
  localDateAt
} = require("./calendarService");

const DEFAULT_TIME_ZONE = "America/Phoenix";
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function id(prefix) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function practiceTimeZone() {
  return process.env.PRACTICE_TIME_ZONE || DEFAULT_TIME_ZONE;
}

function formatClock(hour, minute = 0) {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function toIsoAt(civilDate, hour, minute = 0) {
  return localDateAt(civilDate, formatClock(hour, minute), practiceTimeZone()).toISOString();
}

function nextBusinessDates(count) {
  const dates = [];
  const today = civilDateInTimeZone(new Date(), practiceTimeZone());
  let offset = 1;

  while (dates.length < count) {
    const cursor = addCivilDays(today, offset);
    const day = civilDateWeekday(cursor);
    if (day !== 0 && day !== 6) {
      dates.push(cursor);
    }
    offset += 1;
  }

  return dates;
}

function createSlots() {
  const dates = nextBusinessDates(8);
  const slots = [];

  for (const [providerId, windows] of Object.entries(CANONICAL_PROVIDER_WORKING_HOURS)) {
    dates.forEach((date) => {
      const dayWindows = windows[DAY_NAMES[civilDateWeekday(date)]] || [];
      for (const window of dayWindows) {
        let start = localDateAt(date, window.start, practiceTimeZone());
        const windowEnd = localDateAt(date, window.end, practiceTimeZone());

        while (start.getTime() + 60 * 60 * 1000 <= windowEnd.getTime()) {
          const end = new Date(start.getTime() + 60 * 60 * 1000);
          slots.push({
            id: id("slot"),
            provider_id: providerId,
            start: start.toISOString(),
            end: end.toISOString(),
            type: "new_client_intake",
            available: true
          });
          start = end;
        }
      }
    });
  }
  return slots;
}

const PUBLIC_PAYER_EXCLUSION_NOTE =
  "Practice does not accept Medicaid/AHCCCS, Medicare, Medicare Advantage, or related public-program plans. Offer self-pay or staff callback.";

function practiceName() {
  return process.env.PRACTICE_NAME || "Camelback Integrated Health and Wellness";
}

function practicePhone() {
  return process.env.PRACTICE_PHONE || (process.env.PRACTICE_NAME ? "(555) 010-0000" : "(480) 267-0315");
}

function practicePortalUrl() {
  return process.env.PRACTICE_PORTAL_URL || (process.env.PRACTICE_NAME ? "https://example.com/" : "https://robert-westerman6096.clientsecure.me/");
}

function practiceLocations() {
  if (!process.env.PRACTICE_NAME) {
    return [
      {
        id: "office_40609873",
        name: "Camelback Integrated Health & Wellness",
        street: "4527 North 16th Street Suite 201",
        city: "Phoenix",
        state: "AZ",
        zip: "85016-5352",
        type: "office"
      },
      {
        id: "office_40609833",
        name: "CIHW Telehealth Office",
        state: "AZ",
        type: "telehealth"
      },
      {
        id: "office_53854683",
        name: "OREGON TELEHEALTH CLIENTS",
        city: "Tillamook",
        state: "OR",
        zip: "97141-9132",
        type: "telehealth"
      },
      {
        id: "office_54116990",
        name: "WASHINGTON CLIENTS",
        city: "Spokane",
        state: "WA",
        zip: "99201-0508",
        type: "telehealth"
      }
    ];
  }

  return [
    {
      id: "office_demo",
      name: `${practiceName()} Demo Office`,
      city: process.env.PRACTICE_CITY || "Phoenix",
      state: process.env.PRACTICE_STATE || "AZ",
      zip: process.env.PRACTICE_ZIP || "85001",
      type: "office"
    },
    {
      id: "office_telehealth",
      name: `${practiceName()} Telehealth`,
      state: process.env.PRACTICE_STATE || "AZ",
      type: "telehealth"
    }
  ];
}

function createSeedData() {
  return {
    practice: {
      id: "practice_948557",
      name: practiceName(),
      phone: practicePhone(),
      time_zone: practiceTimeZone(),
      simplepractice_url: practicePortalUrl(),
      locations: practiceLocations()
    },
    payerRules: [
      {
        id: "payer_aetna_commercial",
        payer_name: "Aetna",
        aliases: ["Aetna Commercial", "Aetna PPO", "Aetna HMO"],
        plan_type: "commercial",
        state: "national",
        status: "accepted",
        notes: "Benefits to be checked by staff next business morning.",
        active: true
      },
      {
        id: "payer_bcbs_commercial",
        payer_name: "Blue Cross Blue Shield",
        aliases: ["BCBS", "Blue Cross", "Anthem", "Empire"],
        plan_type: "commercial",
        state: "national",
        status: "accepted",
        notes: "Confirm network and behavioral health carve-out before visit.",
        active: true
      },
      {
        id: "payer_cigna_commercial",
        payer_name: "Cigna",
        aliases: ["Cigna Behavioral", "Evernorth"],
        plan_type: "commercial",
        state: "national",
        status: "accepted",
        notes: "Benefits to be checked by staff next business morning.",
        active: true
      },
      {
        id: "payer_uhc_commercial",
        payer_name: "UnitedHealthcare / Optum",
        aliases: ["UnitedHealthcare", "UHC", "Optum", "United Behavioral Health"],
        plan_type: "commercial",
        state: "national",
        status: "accepted",
        notes: "Benefits to be checked by staff next business morning.",
        active: true
      },
      {
        id: "payer_medicaid_generic",
        payer_name: "AHCCCS / Medicaid",
        aliases: [
          "AHCCCS",
          "Arizona Medicaid",
          "Medicaid",
          "Access",
          "Arizona Health Care Cost Containment System",
          "AHCCCS Medical Assistance",
          "Medical Assistance",
          "Arizona medical assistance"
        ],
        plan_type: "medicaid",
        state: "national",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_ahcccs_acc",
        payer_name: "AHCCCS Complete Care (ACC)",
        aliases: [
          "ACC",
          "AHCCCS Complete Care",
          "Complete Care",
          "ACC plan",
          "AHCCCS ACC",
          "Arizona Complete Care"
        ],
        plan_type: "medicaid",
        state: "national",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_banner_university_family_care",
        payer_name: "Banner-University Family Care",
        aliases: ["Banner University Family Care", "BUFC", "Banner AHCCCS", "Banner Medicaid"],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_molina_healthcare_az",
        payer_name: "Molina Healthcare",
        aliases: [
          "Molina Healthcare of Arizona",
          "Molina Healthcare Community Plan",
          "Molina Complete Care",
          "Molina AHCCCS",
          "Molina Medicaid"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_bcbsa_health_choice",
        payer_name: "Blue Cross Blue Shield of Arizona Health Choice",
        aliases: [
          "BCBSAZ Health Choice",
          "Health Choice Arizona",
          "Health Choice",
          "Steward Health Choice Arizona",
          "Blue Cross Health Choice",
          "BCBS Health Choice",
          "Health Choice Medicaid"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_uhc_community_plan",
        payer_name: "UnitedHealthcare Community Plan",
        aliases: [
          "United Healthcare Community Plan",
          "UHC Community Plan",
          "UnitedHealthcare AHCCCS",
          "United Healthcare AHCCCS",
          "UHC Medicaid",
          "UnitedHealthcare Medicaid",
          "APIPA",
          "UnitedHealthcare Plan"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_mercy_care",
        payer_name: "Mercy Care",
        aliases: [
          "Mercy Care Plan",
          "Mercy Care AHCCCS",
          "Mercy Care Medicaid",
          "Mercy Care RBHA",
          "Mercy Maricopa"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_arizona_complete_health",
        payer_name: "Arizona Complete Health - Complete Care Plan",
        aliases: [
          "Arizona Complete Health",
          "AZ Complete Health",
          "Arizona Complete Health Complete Care Plan",
          "Complete Care Plan",
          "ACH",
          "ACC-RBHA",
          "RBHA",
          "Regional Behavioral Health Agreement",
          "Cenpatico"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_care1st_arizona",
        payer_name: "Care1st Health Plan Arizona",
        aliases: ["Care1st", "Care 1st", "Care1st Arizona", "Care 1st Arizona", "Care1st Medicaid"],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_altcs",
        payer_name: "Arizona Long Term Care System (ALTCS)",
        aliases: [
          "ALTCS",
          "Arizona Long Term Care",
          "Arizona Long-Term Care System",
          "Long Term Care Medicaid",
          "Tribal ALTCS",
          "Elderly and Physical Disability",
          "EPD",
          "LTSS"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_des_ddd",
        payer_name: "DES/DDD",
        aliases: [
          "Department of Economic Security Division of Developmental Disabilities",
          "Division of Developmental Disabilities",
          "DDD",
          "DES DDD",
          "DDD Health Plan",
          "DDD-THP",
          "Tribal Health Program",
          "DDD Tribal Health Program"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_aihp",
        payer_name: "American Indian Health Program (AIHP)",
        aliases: [
          "AIHP",
          "American Indian Health Program",
          "American Indian Health Plan",
          "AHCCCS Fee For Service",
          "AHCCCS Fee-For-Service",
          "FFS Medicaid",
          "Fee for service Medicaid",
          "IHS",
          "Indian Health Service"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_trbha",
        payer_name: "Tribal RBHA / TRBHA",
        aliases: [
          "TRBHA",
          "Tribal RBHA",
          "Tribal Regional Behavioral Health Authority",
          "Gila River TRBHA",
          "Navajo Nation TRBHA",
          "Pascua Yaqui TRBHA",
          "White Mountain Apache TRBHA"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_dcs_chp",
        payer_name: "DCS Comprehensive Health Plan (CHP)",
        aliases: [
          "Comprehensive Health Plan",
          "DCS CHP",
          "CHP",
          "Comprehensive Medical and Dental Program",
          "CMDP",
          "Foster care Medicaid",
          "DCS Medicaid"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_kidscare",
        payer_name: "KidsCare / CHIP",
        aliases: [
          "KidsCare",
          "Kidscare",
          "CHIP",
          "Children's Health Insurance Program",
          "Arizona Children's Health Insurance Program",
          "KidsCare Medicaid"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_ahcccs_categories",
        payer_name: "AHCCCS Medicaid Eligibility Categories",
        aliases: [
          "ALTCS",
          "SSI-Cash",
          "SSI Cash",
          "Title IV-E",
          "Caretaker Relative",
          "Continued Coverage",
          "Transitional Medical Assistance",
          "TMA",
          "Pregnant Woman",
          "Deemed Newborn",
          "Child AHCCCS",
          "YATI",
          "SSI-MAO",
          "SSI MAO",
          "BCCTP",
          "Breast and Cervical Cancer Treatment Program",
          "Freedom to Work",
          "FTW",
          "Continuous Coverage"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_medicare_savings_program",
        payer_name: "Medicare Savings Program (MSP)",
        aliases: [
          "MSP",
          "Medicare Savings Program",
          "QMB",
          "QMB Only",
          "SLMB",
          "QI-1",
          "QI1",
          "Part B Buy-In",
          "Part B Buy In",
          "Dual eligible Medicaid"
        ],
        plan_type: "medicaid",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_medicare_generic",
        payer_name: "Medicare",
        aliases: [
          "Traditional Medicare",
          "Original Medicare",
          "Medicare Part A",
          "Medicare Part B",
          "Railroad Medicare",
          "CMS Medicare"
        ],
        plan_type: "medicare",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_medicare_advantage",
        payer_name: "Medicare Advantage",
        aliases: [
          "Medicare Advantage",
          "Medicare Part C",
          "MA Plan",
          "MAPD",
          "D-SNP",
          "DSNP",
          "Dual Special Needs Plan",
          "Aetna Medicare",
          "Humana Medicare",
          "UnitedHealthcare Medicare",
          "UHC Medicare",
          "Cigna Medicare",
          "Wellcare",
          "Devoted Health Medicare",
          "Blue Cross Medicare Advantage",
          "Medicare replacement plan"
        ],
        plan_type: "medicare",
        state: "AZ",
        status: "not_accepted",
        notes: PUBLIC_PAYER_EXCLUSION_NOTE,
        active: true
      },
      {
        id: "payer_self_pay",
        payer_name: "Self-pay",
        aliases: ["Cash pay", "Private pay", "No insurance"],
        plan_type: "self_pay",
        state: "national",
        status: "accepted",
        notes: "No benefits task needed unless insurance is later added.",
        active: true
      }
    ],
    providers: [
      {
        id: "prov_robert_westerman",
        name: "Robert Westerman, PSYNP",
        gender_label: "male",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: false,
        simplepractice_provider_id: "1479272",
        calendar_id: "robert.westerman@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: {}
      },
      {
        id: "prov_kara_masters",
        name: "Kara Masters",
        gender_label: "female",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: true,
        simplepractice_provider_id: "1480254",
        calendar_id: "kara.masters@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_kara_masters")
      },
      {
        id: "prov_tammy_hostetler",
        name: "Tammy Hostetler",
        gender_label: "female",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: hasWorkingHours(canonicalWorkingHoursForProvider("prov_tammy_hostetler")),
        simplepractice_provider_id: "1480262",
        calendar_id: "tammy.hostetler@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_tammy_hostetler")
      },
      {
        id: "prov_ernest_mall",
        name: "Ernest Mall",
        gender_label: "male",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: hasWorkingHours(canonicalWorkingHoursForProvider("prov_ernest_mall")),
        simplepractice_provider_id: "1787718",
        calendar_id: "ernest.mall@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_ernest_mall")
      },
      {
        id: "prov_haley_hudson",
        name: "Haley Hudson",
        gender_label: "female",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ", "OR"],
        accepts_new_clients: true,
        new_client_slots_available: true,
        simplepractice_provider_id: "1898021",
        calendar_id: "haley.hudson@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_haley_hudson")
      },
      {
        id: "prov_jamie_wade",
        name: "Jamie Wade",
        gender_label: "female",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: true,
        simplepractice_provider_id: "1905443",
        calendar_id: "jamie.wade@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_jamie_wade")
      },
      {
        id: "prov_john_chondropoulos",
        name: "John Chondropoulos",
        gender_label: "male",
        profession: "Psychiatry",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: true,
        simplepractice_provider_id: "1908664",
        calendar_id: "john.chondropoulos@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_john_chondropoulos")
      },
      {
        id: "prov_richard_lewallen",
        name: "Richard Lewallen",
        gender_label: "male",
        profession: "Psychiatric-Mental Health Nursing",
        services: ["medication_management", "evaluation"],
        states_licensed: ["AZ", "WA"],
        accepts_new_clients: true,
        new_client_slots_available: true,
        simplepractice_provider_id: "1965325",
        calendar_id: "richard.lewallen@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_richard_lewallen")
      },
      {
        id: "prov_keith_mcentire",
        name: "Keith McEntire",
        gender_label: "male",
        profession: "Counseling",
        services: ["therapy"],
        states_licensed: ["AZ"],
        accepts_new_clients: true,
        new_client_slots_available: hasWorkingHours(canonicalWorkingHoursForProvider("prov_keith_mcentire")),
        simplepractice_provider_id: "1992327",
        calendar_id: "keith.mcentire@example.com",
        time_zone: "America/Phoenix",
        intake_slot_minutes: 60,
        availability_windows: canonicalWorkingHoursForProvider("prov_keith_mcentire")
      }
    ],
    providerPayerRules: [
      ...[
        "prov_robert_westerman",
        "prov_kara_masters",
        "prov_tammy_hostetler",
        "prov_ernest_mall",
        "prov_haley_hudson",
        "prov_jamie_wade",
        "prov_john_chondropoulos",
        "prov_richard_lewallen",
        "prov_keith_mcentire"
      ].flatMap((providerId, providerIndex) =>
        [
          "payer_aetna_commercial",
          "payer_bcbs_commercial",
          "payer_cigna_commercial",
          "payer_uhc_commercial",
          "payer_self_pay"
        ].map((payerRuleId, payerIndex) => ({
          id: `ppr_${providerIndex + 1}_${payerIndex + 1}`,
          provider_id: providerId,
          payer_rule_id: payerRuleId,
          can_see: true
        }))
      )
    ],
    currentClients: [
      {
        id: "client_001",
        name: "Jamie Rivera",
        dob: "1991-04-12",
        phone: "6025550191",
        email: "jamie@example.com",
        provider_id: "prov_robert_westerman"
      },
      {
        id: "client_002",
        name: "Taylor Brooks",
        dob: "1984-09-22",
        phone: "6025550133",
        email: "taylor@example.com",
        provider_id: "prov_kara_masters"
      }
    ],
    slots: createSlots(),
    leads: [],
    existingPatientRequests: [],
    appointments: [],
    staffTasks: [],
    messages: []
  };
}

module.exports = {
  createSeedData
};
