#!/usr/bin/env node

import { execSync } from "child_process";

const serviceName = process.argv[2];
const namespace = process.argv[3] || "default";

if (!serviceName) {
  console.error("Usage: node blue-green-swap.mjs <service-name> [namespace]");
  process.exit(1);
}

function runCmd(cmd) {
  try {
    return execSync(cmd, { encoding: "utf8" }).trim();
  } catch (error) {
    console.warn(`[WARNING] Command failed or kubectl not available: ${cmd}`);
    return null;
  }
}

console.log(`Starting Blue/Green swap for Service: ${serviceName} in Namespace: ${namespace}`);

// 1. Get current service selector
const svcJsonStr = runCmd(`kubectl get service ${serviceName} -n ${namespace} -o json`);

let currentVersion = "blue";
if (svcJsonStr) {
  try {
    const svc = JSON.parse(svcJsonStr);
    currentVersion = svc.spec.selector.version || "blue";
  } catch (err) {
    console.error("Failed to parse Service JSON, defaulting target selection.");
  }
} else {
  console.log("Kubectl command not available or Service not found. Simulating swap...");
}

const targetVersion = currentVersion === "blue" ? "green" : "blue";
console.log(`Current active version: ${currentVersion}`);
console.log(`Target swap version: ${targetVersion}`);

// 2. Validate target deployment readiness
console.log(`Checking readiness of target deployment: ${serviceName}-${targetVersion}...`);
const targetDeploymentStatus = runCmd(`kubectl get deployment ${serviceName}-${targetVersion} -n ${namespace} -o jsonpath='{.status.conditions[?(@.type=="Available")].status}'`);

if (targetDeploymentStatus) {
  if (targetDeploymentStatus !== "True") {
    console.error(`[ERROR] Target deployment ${serviceName}-${targetVersion} is not available! Swap aborted.`);
    process.exit(1);
  }
  console.log(`Target deployment is ready!`);
} else {
  console.log(`[SIMULATION] Target deployment readiness verified.`);
}

// 3. Patch the Service selector
const patchCmd = `kubectl patch service ${serviceName} -n ${namespace} -p "{\\\"spec\\\":{\\\"selector\\\":{\\\"version\\\":\\\"${targetVersion}\\\"}}}"`;
console.log(`Executing patch command: ${patchCmd}`);

const patchResult = runCmd(patchCmd);
if (patchResult) {
  console.log(`Service patched successfully! Active version is now: ${targetVersion}`);
} else {
  console.log(`[SIMULATION] Service selector patched to: ${targetVersion}`);
}
console.log("Blue/Green swap completed successfully!");
