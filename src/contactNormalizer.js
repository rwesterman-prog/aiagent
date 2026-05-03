function normalizeSpokenEmail(value) {
  const original = String(value || "").trim();
  if (!original) return "";

  let text = original
    .toLowerCase()
    .replace(/^[\s,.;:!?]+|[\s,.;:!?]+$/g, "")
    .replace(/\b(?:my\s+)?e-?mail(?:\s+address)?\s*(?:is|as|:)?\s*/g, "")
    .replace(/\bat\s+sign\b/g, " @ ")
    .replace(/\b(?:at)\b/g, " @ ")
    .replace(/\b(?:dot|period|point)\b/g, " . ")
    .replace(/\b(?:underscore|under\s+score)\b/g, " _ ")
    .replace(/\b(?:dash|hyphen|minus)\b/g, " - ")
    .replace(/\bplus\b/g, " + ");

  if (!text.includes("@") && !/\s[.]|\s@\s/.test(text)) return "";

  const candidate = text
    .replace(/\s*@\s*/g, "@")
    .replace(/\s*\.\s*/g, ".")
    .replace(/\s*_\s*/g, "_")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*\+\s*/g, "+")
    .replace(/\s+/g, "")
    .replace(/^[<("'`]+|[>)"'`,;:!?]+$/g, "")
    .replace(/[.]+$/g, "");

  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(candidate) ? candidate : "";
}

function normalizeEmailText(value) {
  return String(value || "").replace(
    /\b(email(?:\s+address)?(?:\s+is)?\s+)([^.,;!?]*\bat\b[^.,;!?]*(?:\bdot\b|\bperiod\b|\bpoint\b)[^.,;!?]*)/gi,
    (match, prefix, emailText) => {
      const email = normalizeSpokenEmail(emailText);
      return email ? `${prefix}${email}` : match;
    }
  );
}

module.exports = {
  normalizeEmailText,
  normalizeSpokenEmail
};
