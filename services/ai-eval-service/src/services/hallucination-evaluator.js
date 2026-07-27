import { getGoldenDatasetItems } from "../db/seed-golden-dataset.js";

/**
 * Compares assistant completion text against RAG grounding context text to identify ungrounded claims.
 */
export function evaluateHallucination(completionText, groundingContextText, requiredFacts = []) {
  if (!completionText) {
    return { grounded: false, hallucinated: true, score: 0, unsupportedClaims: ["Empty completion text"] };
  }

  if (!groundingContextText) {
    return { grounded: false, hallucinated: true, score: 0, unsupportedClaims: ["No grounding context provided"] };
  }

  const completionLower = completionText.toLowerCase();
  const contextLower = groundingContextText.toLowerCase();
  const unsupportedClaims = [];

  // 1. Extract dollar prices (e.g. $49.99)
  const priceMatches = completionText.match(/\$\d+(?:\.\d{2})?/g) || [];
  for (const price of priceMatches) {
    if (!contextLower.includes(price.toLowerCase())) {
      unsupportedClaims.push(`Price ${price} not found in grounding context`);
    }
  }

  // 2. Check required facts if specified
  for (const fact of requiredFacts) {
    if (!contextLower.includes(fact.toLowerCase())) {
      unsupportedClaims.push(`Fact "${fact}" missing from grounding context`);
    }
  }

  // 3. Extract numbers with units (e.g., 10W, 12h, 30 days)
  const specMatches = completionText.match(/\b\d+\s*(?:w|h|gb|tb|mah|days?|months?)\b/gi) || [];
  for (const spec of specMatches) {
    if (!contextLower.includes(spec.toLowerCase())) {
      unsupportedClaims.push(`Spec "${spec}" not supported by grounding context`);
    }
  }

  const hallucinated = unsupportedClaims.length > 0;
  const score = hallucinated ? Number((1 - Math.min(unsupportedClaims.length * 0.33, 1)).toFixed(2)) : 1.0;

  return {
    grounded: !hallucinated,
    hallucinated,
    score,
    unsupportedClaims
  };
}

export async function runHallucinationBenchmark(dbPool, tenantId, options = {}) {
  const goldenItems = options.goldenItems || await getGoldenDatasetItems(dbPool, tenantId, "hallucination");

  const results = [];
  let groundedCount = 0;

  for (const item of goldenItems) {
    const groundingContext = options.mockGroundingContext || item.metadata?.grounding_context || "";
    const completionOutput = options.mockAssistantCompletion
      ? options.mockAssistantCompletion(item.query_text, item)
      : item.expected_output;

    const evalResult = evaluateHallucination(
      completionOutput,
      groundingContext,
      item.metadata?.required_facts || []
    );

    if (evalResult.grounded) {
      groundedCount++;
    }

    results.push({
      itemId: item.id || item.query_text,
      query: item.query_text,
      groundingContext,
      completionOutput,
      grounded: evalResult.grounded,
      hallucinated: evalResult.hallucinated,
      score: evalResult.score,
      unsupportedClaims: evalResult.unsupportedClaims
    });
  }

  const totalCount = goldenItems.length;
  const groundedRate = totalCount > 0 ? Number((groundedCount / totalCount).toFixed(4)) : 1.0;
  const hallucinationRate = Number((1 - groundedRate).toFixed(4));

  return {
    benchmarkType: "hallucination",
    tenantId,
    totalCount,
    groundedCount,
    hallucinatedCount: totalCount - groundedCount,
    groundedRate,
    hallucinationRate,
    items: results
  };
}
