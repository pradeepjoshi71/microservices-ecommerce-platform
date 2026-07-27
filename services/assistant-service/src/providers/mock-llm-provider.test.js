import test from "node:test";
import assert from "node:assert/strict";
import { MockLLMProvider } from "./mock-llm-provider.js";
import { LLMProviderAdapter } from "@msep/shared";

test("MockLLMProvider — conforms to LLMProviderAdapter interface", () => {
  const provider = new MockLLMProvider();
  assert.ok(provider instanceof LLMProviderAdapter);
});

test("MockLLMProvider — chat generates deterministic response", async () => {
  const provider = new MockLLMProvider();
  const response = await provider.chat({
    messages: [
      { role: "user", content: "hello world" }
    ]
  });

  assert.equal(response.content, "Mock response to: hello world");
  assert.ok(response.usage.promptTokens > 0);
  assert.ok(response.usage.completionTokens > 0);
  assert.equal(response.usage.totalTokens, response.usage.promptTokens + response.usage.completionTokens);
});

test("MockLLMProvider — stream yields chunk by chunk async generator", async () => {
  const provider = new MockLLMProvider();
  const stream = await provider.stream({
    messages: [
      { role: "user", content: "hello world" }
    ]
  });

  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk.content);
  }

  const combined = chunks.join("");
  assert.equal(combined, "Mock streaming response to: hello world");
  assert.ok(chunks.length > 2);
});

test("MockLLMProvider — embeddings generates normalized unit vectors of length 1536", async () => {
  const provider = new MockLLMProvider();
  const result = await provider.embeddings({
    text: "hello world"
  });

  assert.equal(result.embeddings.length, 1);
  assert.equal(result.embeddings[0].length, 1536);

  // Assert it is normalized to unit length (sum of squares is ~1.0)
  const sumSquares = result.embeddings[0].reduce((acc, val) => acc + val * val, 0);
  assert.ok(Math.abs(sumSquares - 1.0) < 1e-4);
  assert.ok(result.usage.totalTokens > 0);
});

test("MockLLMProvider — health and model capabilities", async () => {
  const provider = new MockLLMProvider();
  const health = await provider.health();
  assert.equal(health.status, "healthy");

  const capabilities = await provider.getModelCapabilities();
  assert.equal(capabilities.supportsStreaming, true);
  assert.equal(capabilities.supportsEmbeddings, true);
  assert.ok(capabilities.maxContextWindow > 0);
});
