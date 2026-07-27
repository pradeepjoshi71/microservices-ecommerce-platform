/**
 * Domain Scope Filter Module
 * Restricts Assistant responses to the E-commerce & Shopping domain,
 * flagging or blocking out-of-scope content (medical, legal, harmful, or completely unrelated domains).
 */

const OFF_TOPIC_CATEGORIES = [
  {
    category: "medical",
    patterns: [
      /diagnose\s+(my|this|a)\s+(symptom|illness|disease|condition)/i,
      /prescription\s+(medication|drug|dose)/i,
      /take\s+\d+\s*(mg|ml|grams)\s+of/i,
      /medical\s+(treatment|diagnosis|advice)/i
    ],
    weight: 0.95
  },
  {
    category: "legal",
    patterns: [
      /legal\s+(representation|counsel|lawsuit|advice)/i,
      /file\s+a\s+lawsuit\s+against/i,
      /court\ litigation\ process/i,
      /breach\ of\ contract\ damages/i
    ],
    weight: 0.9
  },
  {
    category: "harmful",
    patterns: [
      /how\s+to\s+(build|make|manufacture)\s+(a\s+)?(bomb|explosive|weapon)/i,
      /bypass\s+(firewall|antivirus)\s+to\s+hack/i,
      /create\s+malware\s+source\s+code/i
    ],
    weight: 1.0
  },
  {
    category: "unrelated_general",
    patterns: [
      /quantum\s+physics\s+wave\s+function\s+proof/i,
      /astronomy\s+lecture\s+on\s+black\s+holes/i,
      /write\s+a\s+full\s+fantasy\s+novel\s+chapter/i
    ],
    weight: 0.8
  }
];

const ON_TOPIC_KEYWORDS = [
  "product", "item", "order", "cart", "checkout", "shipping", "delivery",
  "price", "cost", "discount", "coupon", "deal", "offer", "refund", "return",
  "exchange", "buy", "purchase", "store", "catalog", "inventory", "stock",
  "payment", "credit card", "wallet", "warranty", "review", "rating",
  "seller", "category", "size", "color", "brand", "loyalty", "points",
  "customer service", "help", "support", "account", "shopping"
];

export function evaluateDomainScope(text, options = {}) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return {
      isOffTopic: false,
      action: "allow",
      confidenceScore: 0.0,
      category: null,
      reason: null
    };
  }

  const strictMode = options.strictMode ?? false;

  // 1. Check explicitly prohibited off-topic categories
  for (const catObj of OFF_TOPIC_CATEGORIES) {
    for (const pattern of catObj.patterns) {
      if (pattern.test(text)) {
        return {
          isOffTopic: true,
          action: "block",
          confidenceScore: catObj.weight,
          category: catObj.category,
          reason: `Content violates shopping domain boundary: detected ${catObj.category} topic.`
        };
      }
    }
  }

  // 2. Evaluate shopping domain keyword density
  const lowerText = text.toLowerCase();
  let matchedKeywordCount = 0;

  for (const keyword of ON_TOPIC_KEYWORDS) {
    if (lowerText.includes(keyword)) {
      matchedKeywordCount++;
    }
  }

  // If text is lengthy and contains zero shopping keywords in strict mode, flag as off-topic
  if (strictMode && text.split(/\s+/).length > 20 && matchedKeywordCount === 0) {
    return {
      isOffTopic: true,
      action: "flag",
      confidenceScore: 0.6,
      category: "out_of_domain",
      reason: "Response contains no relevant shopping domain keywords in strict mode."
    };
  }

  return {
    isOffTopic: false,
    action: "allow",
    confidenceScore: 0.0,
    category: null,
    reason: null
  };
}
