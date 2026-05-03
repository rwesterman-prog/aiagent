const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEmailText, normalizeSpokenEmail } = require("../src/contactNormalizer");

test("normalizes spoken email phrases from voice calls", () => {
  assert.equal(
    normalizeSpokenEmail("C Newman at Camelback Recovery dot com"),
    "cnewman@camelbackrecovery.com"
  );
  assert.equal(
    normalizeSpokenEmail("my email is Chris dot Newman at Gmail dot com."),
    "chris.newman@gmail.com"
  );
  assert.equal(normalizeSpokenEmail("J Smith at example dot org"), "jsmith@example.org");
});

test("keeps normal emails clean and rejects non-email text", () => {
  assert.equal(normalizeSpokenEmail("Taylor.Example@CamelbackRecovery.com"), "taylor.example@camelbackrecovery.com");
  assert.equal(normalizeSpokenEmail("not provided"), "");
  assert.equal(normalizeSpokenEmail(""), "");
});

test("normalizes spoken email inside task detail text", () => {
  assert.equal(
    normalizeEmailText("Christopher Newman: Blue Cross Blue Shield (commercial), state AZ, email C Newman at Camelback Recovery dot com."),
    "Christopher Newman: Blue Cross Blue Shield (commercial), state AZ, email cnewman@camelbackrecovery.com."
  );
});
