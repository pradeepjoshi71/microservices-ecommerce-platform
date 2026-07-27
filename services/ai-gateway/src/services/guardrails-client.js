import { createServiceClient } from "@msep/shared";
import { config } from "../config.js";

const guardrailsClient = createServiceClient({
  baseURL: config.GUARDRAILS_SERVICE_URL || "http://guardrails-service:3029"
});

export async function inspectInputGuardrails(input, tenantId, options = {}) {
  try {
    const res = await guardrailsClient.post(
      "/api/v1/guardrails/analyze-input",
      {
        input,
        blockThreshold: options.blockThreshold,
        flagThreshold: options.flagThreshold
      },
      {
        headers: {
          "x-tenant-id": tenantId || "00000000-0000-0000-0000-000000000000",
          "x-internal-token": config.INTERNAL_SERVICE_TOKEN
        }
      }
    );

    return res.data;
  } catch (err) {
    // If client mock or offline in unit test without mock client override, fallback safely
    if (options.mockFn) {
      return options.mockFn(input, tenantId);
    }
    throw err;
  }
}

export async function inspectOutputGuardrails(output, tenantId, options = {}) {
  try {
    const res = await guardrailsClient.post(
      "/api/v1/guardrails/analyze-output",
      {
        output,
        strictMode: options.strictMode ?? true
      },
      {
        headers: {
          "x-tenant-id": tenantId || "00000000-0000-0000-0000-000000000000",
          "x-internal-token": config.INTERNAL_SERVICE_TOKEN
        }
      }
    );

    return res.data;
  } catch (err) {
    if (options.mockFn) {
      return options.mockFn(output, tenantId);
    }
    throw err;
  }
}
