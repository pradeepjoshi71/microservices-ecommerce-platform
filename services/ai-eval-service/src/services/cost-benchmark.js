export async function runCostBenchmark(dbPool, tenantId, options = {}) {
  const sampleMetrics = options.metrics || [
    { type: "chat", promptTokens: 35, completionTokens: 25, totalTokens: 60, cost: 0.00012 },
    { type: "summarize", promptTokens: 45, completionTokens: 15, totalTokens: 60, cost: 0.00012 },
    { type: "recommend", promptTokens: 25, completionTokens: 15, totalTokens: 40, cost: 0.00008 },
    { type: "embeddings", promptTokens: 30, completionTokens: 0, totalTokens: 30, cost: 0.00006 }
  ];

  let totalTokens = 0;
  let totalEstimatedCost = 0;
  const byRequestType = {};

  for (const m of sampleMetrics) {
    totalTokens += m.totalTokens;
    totalEstimatedCost += m.cost;

    if (!byRequestType[m.type]) {
      byRequestType[m.type] = {
        count: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCost: 0
      };
    }

    const typeGroup = byRequestType[m.type];
    typeGroup.count += 1;
    typeGroup.promptTokens += m.promptTokens;
    typeGroup.completionTokens += m.completionTokens;
    typeGroup.totalTokens += m.totalTokens;
    typeGroup.estimatedCost = Number((typeGroup.estimatedCost + m.cost).toFixed(6));
  }

  return {
    benchmarkType: "cost",
    tenantId,
    totalRequests: sampleMetrics.length,
    totalTokens,
    totalEstimatedCost: Number(totalEstimatedCost.toFixed(6)),
    byRequestType
  };
}
