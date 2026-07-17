import test from "node:test";
import assert from "node:assert/strict";
import { LLMProviderAdapter } from "./providers/llm-provider-adapter.js";

test("LLMProviderAdapter — cannot be instantiated directly", () => {
  assert.throws(
    () => {
      new LLMProviderAdapter();
    },
    (err) => {
      return err instanceof TypeError && err.message.includes("Cannot instantiate abstract class");
    }
  );
});

test("LLMProviderAdapter — subclass can be instantiated", () => {
  class TestAdapter extends LLMProviderAdapter {}
  const adapter = new TestAdapter();
  assert.ok(adapter instanceof LLMProviderAdapter);
});

test("LLMProviderAdapter — unimplemented abstract methods throw errors", async () => {
  class TestAdapter extends LLMProviderAdapter {}
  const adapter = new TestAdapter();

  await assert.rejects(
    () => adapter.chat({ messages: [] }),
    /Method 'chat\(\)' must be implemented/
  );

  await assert.rejects(
    () => adapter.stream({ messages: [] }),
    /Method 'stream\(\)' must be implemented/
  );

  await assert.rejects(
    () => adapter.embeddings({ text: "hello" }),
    /Method 'embeddings\(\)' must be implemented/
  );

  await assert.rejects(
    () => adapter.health(),
    /Method 'health\(\)' must be implemented/
  );

  await assert.rejects(
    () => adapter.getModelCapabilities("test-model"),
    /Method 'getModelCapabilities\(\)' must be implemented/
  );
});
