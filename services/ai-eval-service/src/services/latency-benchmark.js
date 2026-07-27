export function calculatePercentile(sortedArr, percentile) {
  if (!sortedArr || sortedArr.length === 0) return 0;
  const index = Math.ceil((percentile / 100) * sortedArr.length) - 1;
  const clampedIndex = Math.max(0, Math.min(index, sortedArr.length - 1));
  return Number(sortedArr[clampedIndex].toFixed(2));
}

export async function runLatencyBenchmark(dbPool, tenantId, options = {}) {
  const sampleLatencies = options.latencies || {
    "ai-gateway": [5, 8, 10, 12, 15, 22, 35, 45, 60, 88],
    "assistant-service": [40, 55, 70, 85, 95, 120, 150, 180, 210, 250],
    "guardrails-service": [3, 4, 6, 8, 10, 12, 14, 15, 20, 28],
    "prompt-management-service": [2, 3, 5, 7, 9, 11, 13, 15, 18, 22]
  };

  const byService = {};

  for (const [service, values] of Object.entries(sampleLatencies)) {
    const sorted = [...values].sort((a, b) => a - b);
    byService[service] = {
      p50: calculatePercentile(sorted, 50),
      p95: calculatePercentile(sorted, 95),
      p99: calculatePercentile(sorted, 99),
      min: Number(sorted[0].toFixed(2)),
      max: Number(sorted[sorted.length - 1].toFixed(2)),
      samplesCount: sorted.length
    };
  }

  return {
    benchmarkType: "latency",
    tenantId,
    byService
  };
}
