const test = require("node:test");
const assert = require("node:assert/strict");

const { findProviderByName } = require("../src/providerMatcher");
const { createSeedData } = require("../src/seedData");

test("provider matcher resolves Kara Masters from phonetic spelling", () => {
  const data = createSeedData();

  assert.equal(findProviderByName("Kara Masters", data.providers)?.id, "prov_kara_masters");
  assert.equal(findProviderByName("Cara Masters", data.providers)?.id, "prov_kara_masters");
  assert.equal(findProviderByName("Cara", data.providers)?.id, "prov_kara_masters");
});

test("provider matcher resolves unique last names and common first-name variants", () => {
  const data = createSeedData();

  assert.equal(findProviderByName("Masters", data.providers)?.id, "prov_kara_masters");
  assert.equal(findProviderByName("Rob", data.providers)?.id, "prov_robert_westerman");
  assert.equal(findProviderByName("Hailey", data.providers)?.id, "prov_haley_hudson");
  assert.equal(findProviderByName("Jon", data.providers)?.id, "prov_john_chondropoulos");
});

test("provider matcher avoids ambiguous first-name-only matches", () => {
  const providers = [
    { id: "prov_one", name: "Robert Alpha" },
    { id: "prov_two", name: "Robert Beta" }
  ];

  assert.equal(findProviderByName("Robert", providers), null);
  assert.equal(findProviderByName("Beta", providers)?.id, "prov_two");
});
