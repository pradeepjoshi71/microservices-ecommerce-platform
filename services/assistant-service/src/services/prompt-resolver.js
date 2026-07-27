import { createServiceClient } from "@msep/shared";
import { config } from "../config.js";

const promptClient = createServiceClient({
  baseURL: config.PROMPT_SERVICE_URL || "http://prompt-management-service:3028"
});

const DEFAULT_FALLBACK_PROMPT = {
  template: {
    name: "default_assistant",
    version: 1
  },
  active_version: {
    id: "fallback-version-id",
    version_number: 1,
    content: "You are a helpful shopping assistant. Context:\n{{grounding_context}}\nUser message: {{user_message}}",
    input_variables: ["grounding_context", "user_message"]
  }
};

export async function resolveActivePrompt(promptKey, tenantId, options = {}) {
  const key = promptKey || "shopping_assistant";

  try {
    const res = await promptClient.get(`/api/v1/prompts/resolve/${key}`, {
      headers: {
        "x-tenant-id": tenantId,
        "x-internal-token": config.INTERNAL_SERVICE_TOKEN
      }
    });

    if (res.data && res.data.active_version) {
      return res.data;
    }
  } catch (err) {
    if (options.mockPromptResolver) {
      return options.mockPromptResolver(key, tenantId);
    }
  }

  return DEFAULT_FALLBACK_PROMPT;
}

export function interpolatePrompt(promptTemplateText, variables = {}) {
  let result = promptTemplateText || "";
  for (const [key, value] of Object.entries(variables)) {
    const regex = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "g");
    result = result.replace(regex, value !== undefined && value !== null ? String(value) : "");
  }
  return result;
}
