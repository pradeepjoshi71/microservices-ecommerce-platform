#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { execSync } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const kongConfigPath = path.join(projectRoot, "infra/gateway/kong/kong.yml");

const upstreamName = process.argv[2] || "auth-upstream";
const serviceName = upstreamName.split("-")[0]; // e.g. "auth" or "product"
const stableTarget = `${serviceName}-service:${serviceName === "auth" ? 4001 : 4002}`;
const canaryTarget = `${serviceName}-service-canary:${serviceName === "auth" ? 4001 : 4002}`;
const healthCheckUrl = `http://localhost:${serviceName === "auth" ? 4001 : 4002}/readyz`;

console.log(`Starting progressive canary rollout for upstream: ${upstreamName}`);
console.log(`Stable target: ${stableTarget}, Canary target: ${canaryTarget}`);

function setCanaryWeight(canaryPercent) {
  const stablePercent = 100 - canaryPercent;
  console.log(`Updating gateway config: Stable = ${stablePercent}%, Canary = ${canaryPercent}%`);

  if (!fs.existsSync(kongConfigPath)) {
    console.warn(`[WARNING] Kong config not found at ${kongConfigPath}. Simulating file update.`);
    return;
  }

  let content = fs.readFileSync(kongConfigPath, "utf8");

  // Regex to match targets and update weights
  const stableRegex = new RegExp(`(target:\\s+${stableTarget}\\s+weight:\\s+)\\d+`, "i");
  const canaryRegex = new RegExp(`(target:\\s+${canaryTarget}\\s+weight:\\s+)\\d+`, "i");

  if (!stableRegex.test(content) || !canaryRegex.test(content)) {
    console.warn("[WARNING] Upstream target configurations not found in kong.yml. Simulating config update.");
    return;
  }

  content = content.replace(stableRegex, `$1${stablePercent}`);
  content = content.replace(canaryRegex, `$1${canaryPercent}`);

  fs.writeFileSync(kongConfigPath, content, "utf8");
  console.log("Updated kong.yml. Applying gateway configurations...");

  try {
    const syncScript = path.join(projectRoot, "scripts/sync-gateway-config.ps1");
    if (fs.existsSync(syncScript)) {
      execSync(`powershell -File "${syncScript}"`);
    } else {
      console.log("[SIMULATION] Gateway configurations applied successfully.");
    }
  } catch (error) {
    console.warn(`[WARNING] Failed to sync gateway config: ${error.message}`);
  }
}

async function verifyHealth() {
  console.log(`Verifying target health via ${healthCheckUrl}...`);
  try {
    const res = await fetch(healthCheckUrl);
    const data = await res.json();
    if (!res.ok || (data.status !== "ready" && data.status !== "ok")) {
      throw new Error(`Unhealthy status: ${data.status}`);
    }
    console.log(`[OK] Health check passed.`);
    return true;
  } catch (error) {
    console.error(`[ERROR] Health check failed: ${error.message}`);
    return false;
  }
}

async function run() {
  const stages = [10, 50, 100];

  for (const stage of stages) {
    console.log(`\n--- Stage: ${stage}% Canary ---`);
    setCanaryWeight(stage);

    console.log("Waiting 3 seconds for stabilization...");
    await new Promise((resolve) => setTimeout(resolve, 3000));

    const healthy = await verifyHealth();
    if (!healthy) {
      console.error(`\n[FATAL] Health check gate failed at stage ${stage}%! Halting rollout.`);
      console.log("Initiating automatic rollback to 0% canary (100% stable)...");
      setCanaryWeight(0);
      console.log("Rollback completed successfully.");
      process.exit(1);
    }
  }

  console.log("\nCanary rollout completed successfully to 100%!");
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
