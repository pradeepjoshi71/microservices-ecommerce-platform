/**
 * PII Detection and Redaction Module
 * Detects and redacts sensitive Personally Identifiable Information (PII)
 * including Emails, Phone Numbers, Credit/Debit Card Numbers, SSNs, and IP Addresses.
 */

const PII_PATTERNS = [
  {
    type: "email",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    placeholder: "[EMAIL_REDACTED]"
  },
  {
    type: "phone",
    pattern: /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    placeholder: "[PHONE_REDACTED]"
  },
  {
    type: "ssn",
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    placeholder: "[SSN_REDACTED]"
  },
  {
    type: "credit_card",
    pattern: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12}|(?:2131|1800|35\d{3})\d{11}|\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4})\b/g,
    placeholder: "[CARD_REDACTED]"
  },
  {
    type: "ip_address",
    pattern: /\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\b/g,
    placeholder: "[IP_REDACTED]"
  }
];

export function redactPii(text, options = {}) {
  if (typeof text !== "string" || text.length === 0) {
    return {
      originalText: text || "",
      redactedText: text || "",
      hasPii: false,
      detectedTypes: [],
      count: 0
    };
  }

  const targetTypes = options.types && options.types.length > 0 ? new Set(options.types) : null;
  const detectedTypesSet = new Set();
  let redactedText = text;
  let totalCount = 0;

  for (const entry of PII_PATTERNS) {
    if (targetTypes && !targetTypes.has(entry.type)) {
      continue;
    }

    const placeholder = options.customPlaceholder || entry.placeholder;
    const matches = redactedText.match(entry.pattern);

    if (matches && matches.length > 0) {
      detectedTypesSet.add(entry.type);
      totalCount += matches.length;
      redactedText = redactedText.replace(entry.pattern, placeholder);
    }
  }

  const detectedTypes = Array.from(detectedTypesSet);

  return {
    originalText: text,
    redactedText,
    hasPii: totalCount > 0,
    detectedTypes,
    count: totalCount
  };
}
