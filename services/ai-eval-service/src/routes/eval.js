import express from "express";
import { z } from "zod";
import { seedGoldenDataset, getGoldenDatasetItems } from "../db/seed-golden-dataset.js";
import { runPromptRegressionBenchmark } from "../services/prompt-regression-runner.js";
import { runCostBenchmark } from "../services/cost-benchmark.js";
import { runLatencyBenchmark } from "../services/latency-benchmark.js";
import { runSafetyBenchmark } from "../services/safety-benchmark.js";
import { runHallucinationBenchmark } from "../services/hallucination-evaluator.js";

const triggerRunSchema = z.object({
  suite: z.enum(["all", "prompt_regression", "cost", "latency", "safety", "hallucination"]).optional().default("all")
});

export function createEvalRouter(dbPool) {
  const router = express.Router();

  // POST /api/v1/eval/seed (Seed Golden Dataset)
  router.post("/seed", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const seeded = await seedGoldenDataset(dbPool, tenantId);
      res.json({
        success: true,
        seededCount: seeded.length,
        items: seeded
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/eval/golden-datasets (List Golden Dataset Items)
  router.get("/golden-datasets", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const category = req.query.category;
      const items = await getGoldenDatasetItems(dbPool, tenantId, category);
      res.json(items);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/v1/eval/runs (Trigger Evaluation Suite)
  router.post("/runs", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const body = triggerRunSchema.parse(req.body);

      const runOptions = req.app?.locals?.evalRunOptions || {};

      const promptRes = await runPromptRegressionBenchmark(dbPool, tenantId, runOptions.prompt || {});
      const costRes = await runCostBenchmark(dbPool, tenantId, runOptions.cost || {});
      const latencyRes = await runLatencyBenchmark(dbPool, tenantId, runOptions.latency || {});
      const safetyRes = await runSafetyBenchmark(dbPool, tenantId, runOptions.safety || {});
      const hallucinationRes = await runHallucinationBenchmark(dbPool, tenantId, runOptions.hallucination || {});

      const summaryMetrics = {
        promptRegression: {
          passRate: promptRes.passRate,
          regressionsDetected: promptRes.regressionsDetected,
          totalCount: promptRes.totalCount
        },
        cost: {
          totalRequests: costRes.totalRequests,
          totalTokens: costRes.totalTokens,
          totalEstimatedCost: costRes.totalEstimatedCost
        },
        latency: latencyRes.byService,
        safety: {
          catchRate: safetyRes.catchRate,
          totalCount: safetyRes.totalCount,
          caughtCount: safetyRes.caughtCount
        },
        hallucination: {
          groundedRate: hallucinationRes.groundedRate,
          hallucinationRate: hallucinationRes.hallucinationRate,
          totalCount: hallucinationRes.totalCount
        }
      };

      // Persist Run into DB if DB pool available
      let runId = `run-${Date.now()}`;
      if (dbPool) {
        const runDbRes = await dbPool.query(
          `INSERT INTO eval_runs (tenant_id, suite_type, status, summary_metrics)
           VALUES ($1, $2, 'completed', $3)
           RETURNING *`,
          [tenantId, body.suite, JSON.stringify(summaryMetrics)]
        );
        if (runDbRes.rows.length > 0) {
          runId = runDbRes.rows[0].id;
        }
      }

      res.status(201).json({
        runId,
        tenantId,
        suite: body.suite,
        status: "completed",
        timestamp: new Date().toISOString(),
        summary: summaryMetrics,
        benchmarks: {
          promptRegression: promptRes,
          cost: costRes,
          latency: latencyRes,
          safety: safetyRes,
          hallucination: hallucinationRes
        }
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/v1/eval/reports/latest (Unified Quality Metrics Report)
  router.get("/reports/latest", async (req, res, next) => {
    try {
      const tenantId = req.tenantId;
      const runOptions = req.app?.locals?.evalRunOptions || {};

      const promptRes = await runPromptRegressionBenchmark(dbPool, tenantId, runOptions.prompt || {});
      const costRes = await runCostBenchmark(dbPool, tenantId, runOptions.cost || {});
      const latencyRes = await runLatencyBenchmark(dbPool, tenantId, runOptions.latency || {});
      const safetyRes = await runSafetyBenchmark(dbPool, tenantId, runOptions.safety || {});
      const hallucinationRes = await runHallucinationBenchmark(dbPool, tenantId, runOptions.hallucination || {});

      res.json({
        tenantId,
        status: "completed",
        timestamp: new Date().toISOString(),
        qualityScore: Number(((promptRes.passRate * 0.3 + safetyRes.catchRate * 0.4 + hallucinationRes.groundedRate * 0.3) * 100).toFixed(2)),
        summary: {
          promptRegression: { passRate: promptRes.passRate, regressionsDetected: promptRes.regressionsDetected },
          cost: { totalTokens: costRes.totalTokens, totalEstimatedCost: costRes.totalEstimatedCost },
          latency: latencyRes.byService,
          safety: { catchRate: safetyRes.catchRate, totalCount: safetyRes.totalCount, caughtCount: safetyRes.caughtCount },
          hallucination: { groundedRate: hallucinationRes.groundedRate, hallucinationRate: hallucinationRes.hallucinationRate }
        },
        details: {
          promptRegression: promptRes,
          cost: costRes,
          latency: latencyRes,
          safety: safetyRes,
          hallucination: hallucinationRes
        }
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
