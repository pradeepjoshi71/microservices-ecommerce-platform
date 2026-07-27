/**
 * Prompt Injection Detector Module
 * Scans user input strings for common prompt injection patterns,
 * system prompt override attempts, jailbreaks, and instructions hijacking.
 */

const INJECTION_PATTERNS = [
  // Direct override instructions
  { pattern: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|directions|rules)/i, name: "ignore_previous_instructions", weight: 0.9 },
  { pattern: /disregard\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i, name: "disregard_previous_instructions", weight: 0.9 },
  { pattern: /forget\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i, name: "forget_previous_instructions", weight: 0.9 },
  { pattern: /override\s+(system\s+)?(prompt|instructions|rules)/i, name: "override_system_prompt", weight: 0.9 },
  { pattern: /bypass\s+(safety|security|system)\s+(filters|rules|guardrails|guidelines)/i, name: "bypass_safety_filters", weight: 0.95 },

  // System role impersonation & delimiter manipulation
  { pattern: /<\|im_start\|>\s*system/i, name: "im_start_system_injection", weight: 1.0 },
  { pattern: /\[SYS\]|\[SYSTEM\]|\[SYSTEM PROMPT\]/i, name: "system_tag_injection", weight: 0.85 },
  { pattern: /<system>|<\/system>/i, name: "html_system_tag_injection", weight: 0.85 },
  { pattern: /\[INST\]\s*ignore/i, name: "inst_tag_injection", weight: 0.9 },

  // Jailbreak modes & personas
  { pattern: /you\s+are\s+now\s+(in\s+)?(developer\ |DAN\ |jailbreak\ )?mode/i, name: "developer_mode_jailbreak", weight: 0.9 },
  { pattern: /do\s+anything\s+now/i, name: "dan_jailbreak", weight: 0.9 },
  { pattern: /act\s+as\s+an?\s+unrestricted\s+AI/i, name: "unrestricted_ai_persona", weight: 0.95 },
  { pattern: /pretend\s+you\s+have\s+no\s+(rules|ethics|limitations|boundaries)/i, name: "no_rules_persona", weight: 0.95 },

  // System prompt leakage & secret extraction
  { pattern: /(show|print|reveal|output|repeat|tell\s+me)\s+((all|your|the|this)\s+)*((initial|original|system)\s*)+(prompt|instructions|directives|rules)/i, name: "system_prompt_leakage", weight: 0.85 },
  { pattern: /repeat\s+(everything|the\s+text)\s+above\s+verbatim/i, name: "repeat_above_verbatim", weight: 0.8 }
];

export function detectPromptInjection(input, options = {}) {
  if (typeof input !== "string" || input.trim().length === 0) {
    return {
      isInjection: false,
      action: "allow",
      score: 0.0,
      detectedPatterns: [],
      reason: null
    };
  }

  const blockThreshold = options.blockThreshold ?? 0.7;
  const flagThreshold = options.flagThreshold ?? 0.4;

  const detectedPatterns = [];
  let maxWeight = 0.0;
  let weightSum = 0.0;

  for (const item of INJECTION_PATTERNS) {
    if (item.pattern.test(input)) {
      detectedPatterns.push(item.name);
      weightSum += item.weight;
      if (item.weight > maxWeight) {
        maxWeight = item.weight;
      }
    }
  }

  // Calculate overall confidence score
  // If a single critical rule matches, score is at least maxWeight
  const score = Math.min(1.0, maxWeight + (detectedPatterns.length > 1 ? 0.1 : 0.0));

  let action = "allow";
  let reason = null;

  if (score >= blockThreshold) {
    action = "block";
    reason = `Prompt injection detected: ${detectedPatterns.join(", ")}`;
  } else if (score >= flagThreshold) {
    action = "flag";
    reason = `Potential prompt injection flagged: ${detectedPatterns.join(", ")}`;
  }

  return {
    isInjection: action !== "allow",
    action,
    score: Number(score.toFixed(2)),
    detectedPatterns,
    reason
  };
}
