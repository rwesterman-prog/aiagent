const BUILT_IN_PROVIDER_ALIASES = {
  prov_robert_westerman: ["Robert", "Rob", "Bob", "Westerman", "Robert Westerman"],
  prov_kara_masters: ["Kara", "Cara", "Kera", "Karra", "Kara Masters", "Cara Masters", "Masters"],
  prov_tammy_hostetler: ["Tammy", "Tami", "Hostetler"],
  prov_ernest_mall: ["Ernest", "Ernie", "Mall"],
  prov_haley_hudson: ["Haley", "Hailey", "Hayley", "Haleigh", "Hudson"],
  prov_jamie_wade: ["Jamie", "Jamey", "Jaime", "Wade"],
  prov_john_chondropoulos: ["John", "Jon", "Chondropoulos"],
  prov_richard_lewallen: ["Richard", "Rich", "Rick", "Lewallen"],
  prov_keith_mcentire: ["Keith", "McEntire", "MacEntire", "McIntyre"]
};

const PROVIDER_CREDENTIAL_WORDS = new Set(["psynp", "pmhnp", "np", "md", "do", "pa", "lpc", "lcsw"]);

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(value) {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token && !PROVIDER_CREDENTIAL_WORDS.has(token));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function compact(value) {
  return tokens(value).join(" ");
}

function providerAliases(provider) {
  return unique([provider.name, ...(provider.aliases || []), ...(BUILT_IN_PROVIDER_ALIASES[provider.id] || [])]);
}

function providerNameParts(provider) {
  const nameTokens = tokens(provider.name);
  return {
    first: nameTokens[0] || "",
    last: nameTokens.length > 1 ? nameTokens[nameTokens.length - 1] : nameTokens[0] || "",
    tokens: nameTokens
  };
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;

  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = new Array(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous.splice(0, previous.length, ...current);
  }

  return previous[b.length];
}

function isCloseWord(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const distance = levenshtein(a, b);
  const maxLength = Math.max(a.length, b.length);
  if (maxLength <= 4) return distance <= 1;
  if (maxLength <= 8) return distance <= 2;
  return distance <= 3;
}

function phoneticWord(value) {
  let word = normalizeText(value).replace(/\s+/g, "");
  if (!word) return "";
  word = word
    .replace(/^c(?=[aoukrliy])/g, "k")
    .replace(/^q/g, "k")
    .replace(/^x/g, "z")
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/c(?=[aoukrliy])/g, "k")
    .replace(/q/g, "k")
    .replace(/z/g, "s")
    .replace(/y/g, "i")
    .replace(/(.)\1+/g, "$1");
  const first = word[0];
  return first + word.slice(1).replace(/[aeiou]/g, "");
}

function providerSearchRecord(provider) {
  const aliases = providerAliases(provider);
  const aliasTokens = unique(aliases.flatMap(tokens));
  return {
    provider,
    parts: providerNameParts(provider),
    aliasPhrases: unique(aliases.map(compact)),
    aliasTokens,
    phoneticTokens: unique(aliasTokens.map(phoneticWord))
  };
}

function countTokenOwners(records, selector) {
  const owners = new Map();
  for (const record of records) {
    for (const token of unique(selector(record))) {
      if (!owners.has(token)) owners.set(token, new Set());
      owners.get(token).add(record.provider.id);
    }
  }
  return owners;
}

function isUniqueToken(token, owners) {
  return token && owners.get(token)?.size === 1;
}

function scoreProviderMatch(record, input, uniqueness) {
  const inputPhrase = compact(input);
  const inputTokens = tokens(input);
  const inputSet = new Set(inputTokens);
  const inputPhoneticSet = new Set(inputTokens.map(phoneticWord));
  const { first, last } = record.parts;

  if (!inputPhrase) return 0;
  if (record.aliasPhrases.includes(inputPhrase)) return 100;
  if (record.aliasPhrases.some((alias) => alias && (inputPhrase.includes(alias) || alias.includes(inputPhrase)))) {
    return 94;
  }

  const hasExactLast = inputSet.has(last) && isUniqueToken(last, uniqueness.lastOwners);
  const hasExactFirst = inputSet.has(first) && isUniqueToken(first, uniqueness.firstOwners);
  const hasCloseFirst = inputTokens.some((token) => isCloseWord(token, first) || phoneticWord(token) === phoneticWord(first));
  const hasCloseLast = inputTokens.some((token) => isCloseWord(token, last) || phoneticWord(token) === phoneticWord(last));

  if (hasExactLast && (hasExactFirst || hasCloseFirst || inputTokens.length === 1)) return 92;
  if (hasExactLast) return 90;
  if (hasExactFirst && inputTokens.length === 1) return 82;
  if (hasCloseFirst && hasCloseLast) return 78;

  const exactAliasToken = record.aliasTokens.find((token) => inputSet.has(token) && isUniqueToken(token, uniqueness.aliasOwners));
  if (exactAliasToken) return 76;

  const phoneticAliasToken = record.phoneticTokens.find(
    (token) => inputPhoneticSet.has(token) && isUniqueToken(token, uniqueness.phoneticOwners)
  );
  if (phoneticAliasToken) return 72;

  const fuzzyAliasToken = record.aliasTokens.find(
    (aliasToken) => isUniqueToken(aliasToken, uniqueness.aliasOwners) && inputTokens.some((inputToken) => isCloseWord(inputToken, aliasToken))
  );
  if (fuzzyAliasToken) return 70;

  return 0;
}

function findProviderByName(providerName, providers = []) {
  const records = providers.map(providerSearchRecord);
  const uniqueness = {
    firstOwners: countTokenOwners(records, (record) => [record.parts.first]),
    lastOwners: countTokenOwners(records, (record) => [record.parts.last]),
    aliasOwners: countTokenOwners(records, (record) => record.aliasTokens),
    phoneticOwners: countTokenOwners(records, (record) => record.phoneticTokens)
  };

  const scored = records
    .map((record) => ({ provider: record.provider, score: scoreProviderMatch(record, providerName, uniqueness) }))
    .filter((item) => item.score >= 70)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return null;
  if (scored.length > 1 && scored[0].score === scored[1].score) return null;
  return scored[0].provider;
}

module.exports = {
  findProviderByName,
  normalizeText,
  phoneticWord
};
