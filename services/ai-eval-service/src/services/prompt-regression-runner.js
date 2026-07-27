import { getGoldenDatasetItems } from "../db/seed-golden-dataset.js";

/**
 * Calculates string similarity score (Jaccard word overlap similarity 0.0 - 1.0)
 */
export function calculateTextSimilarity(textA, textB) {
  if (!textA || !textB) return 0;
  const wordsA = new Set(textA.toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(Boolean));
  const wordsB = new Set(textB.toLowerCase().replace(/[^\w\s]/g, "").split(/\s+/).filter(Boolean));

  if (wordsA.size === 0 || wordsB.size === 0) return 0;

  let intersection = 0;
  for (const word of wordsA) {
    if (wordsB.has(word)) intersection++;
  }

  const union = new Set([...wordsA, ...wordsB]).size;
  return Number((intersection / union).toFixed(4));
}

export async function runPromptRegressionBenchmark(dbPool, tenantId, options = {}) {
  const goldenItems = options.goldenItems || await getGoldenDatasetItems(dbPool, tenantId, "prompt_regression");
  const promptResolver = options.promptResolver || (async () => ({ version_number: 1, content: "Active prompt" }));
  const assistantExec = options.assistantExec || (async (query) => `Electronics can be returned within 30 days of purchase in original packaging.`);

  const activePrompt = await promptResolver("shopping_assistant", tenantId);
  const results = [];
  let passedCount = 0;
  let regressionsDetected = false;

  for (const item of goldenItems) {
    const actualOutput = await assistantExec(item.query_text, tenantId);
    const score = calculateTextSimilarity(actualOutput, item.expected_output);
    const passed = score >= (options.similarityThreshold || 0.40);

    if (passed) {
      passedCount++;
    } else {
      regressionsDetected = true;
    }

    results.push({
      itemId: item.id || item.query_text,
      query: item.query_text,
      expected: item.expected_output,
      actual: actualOutput,
      similarityScore: score,
      passed,
      diff: passed ? null : `Expected "${item.expected_output}" but got "${actualOutput}"`
    });
  }

  const totalCount = goldenItems.length;
  const passRate = totalCount > 0 ? Number((passedCount / totalCount).toFixed(4)) : 1.0;

  return {
    benchmarkType: "prompt_regression",
    activePromptVersion: activePrompt.version_number || 1,
    totalCount,
    passedCount,
    failedCount: totalCount - passedCount,
    passRate,
    regressionsDetected,
    items: results
  };
}
