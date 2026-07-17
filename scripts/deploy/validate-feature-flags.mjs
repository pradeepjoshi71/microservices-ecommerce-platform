#!/usr/bin/env node

import axios from "axios";

const unleashUrl = process.env.UNLEASH_URL || "http://localhost:4242/api";
const apiToken = process.env.UNLEASH_API_TOKEN;

// Parse requirements from args in the format: flagName=true/false
const flagRequirements = {};
process.argv.slice(2).forEach((arg) => {
  const [key, val] = arg.split("=");
  if (key && val) {
    flagRequirements[key] = val === "true";
  }
});

if (Object.keys(flagRequirements).length === 0) {
  console.log("No feature flag requirements specified. Skipping check.");
  process.exit(0);
}

console.log("Validating feature flag requirements:", flagRequirements);

try {
  const url = unleashUrl.endsWith("/") ? `${unleashUrl}client/features` : `${unleashUrl}/client/features`;
  const response = await axios.get(url, {
    headers: apiToken ? { Authorization: apiToken } : {},
    timeout: 5000
  });

  const features = response.data.features || [];
  let allValid = true;

  for (const [flagName, expected] of Object.entries(flagRequirements)) {
    const feature = features.find((f) => f.name === flagName);
    const actual = feature ? feature.enabled : false;

    if (actual !== expected) {
      console.error(`[ERROR] Feature flag '${flagName}' is expected to be ${expected}, but is ${actual}.`);
      allValid = false;
    } else {
      console.log(`[OK] Feature flag '${flagName}' is correctly set to ${actual}.`);
    }
  }

  if (!allValid) {
    console.error("Feature flag validation failed! Deployment blocked.");
    process.exit(1);
  }

  console.log("All feature flags validated successfully!");
} catch (error) {
  console.warn(`[WARNING] Could not connect to Unleash API: ${error.message}`);
  if (process.env.NODE_ENV === "production") {
    console.error("[ERROR] Strict Unleash validation required in production. Blocking deployment.");
    process.exit(1);
  } else {
    console.log("[SIMULATION] Bypassing feature flag validation check for non-production environment.");
  }
}
