#!/usr/bin/env node

import axios from "axios";

const grafanaUrl = process.env.GRAFANA_URL || "http://localhost:3000";
const grafanaToken = process.env.GRAFANA_API_KEY || process.env.GRAFANA_TOKEN;

const serviceName = process.argv[2] || "unknown-service";
const version = process.argv[3] || "latest";
const status = process.argv[4] || "completed";

if (!grafanaToken) {
  console.warn("[WARNING] GRAFANA_TOKEN not set. Simulating Grafana deployment annotation...");
  console.log(`[SIMULATION] Grafana annotation logged: Deployment of ${serviceName}@${version} status: ${status}`);
  process.exit(0);
}

const annotation = {
  text: `Deploying ${serviceName} v${version} (${status})`,
  tags: ["deployment", serviceName, version, status],
  time: Date.now()
};

console.log(`Sending annotation to Grafana at ${grafanaUrl}...`);

try {
  const response = await axios.post(`${grafanaUrl}/api/annotations`, annotation, {
    headers: {
      Authorization: `Bearer ${grafanaToken}`,
      "Content-Type": "application/json"
    },
    timeout: 5000
  });

  console.log("Grafana annotation created successfully! ID:", response.data.id);
  process.exit(0);
} catch (error) {
  console.error(`[ERROR] Failed to post annotation to Grafana: ${error.message}`);
  process.exit(0);
}
