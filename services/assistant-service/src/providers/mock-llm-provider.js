import { LLMProviderAdapter } from "@msep/shared";

/**
 * Concrete Mock Implementation of LLMProviderAdapter for offline development and contract testing.
 */
export class MockLLMProvider extends LLMProviderAdapter {
  /**
   * Generates a non-streaming chat completion.
   */
  async chat(options) {
    if (!options || !Array.isArray(options.messages) || options.messages.length === 0) {
      throw new Error("Invalid request: messages array is required.");
    }

    const lastMessage = options.messages[options.messages.length - 1].content;
    const content = `Mock response to: ${lastMessage}`;

    return {
      content,
      usage: {
        promptTokens: lastMessage.split(/\s+/).length,
        completionTokens: content.split(/\s+/).length,
        totalTokens: lastMessage.split(/\s+/).length + content.split(/\s+/).length
      }
    };
  }

  /**
   * Generates a streaming chat completion.
   */
  async stream(options) {
    if (!options || !Array.isArray(options.messages) || options.messages.length === 0) {
      throw new Error("Invalid request: messages array is required.");
    }

    const lastMessage = options.messages[options.messages.length - 1].content;
    const text = `Mock streaming response to: ${lastMessage}`;
    const chunks = text.split(" ");

    // Async generator function to yield chunks
    const generator = async function* () {
      for (let i = 0; i < chunks.length; i++) {
        const word = chunks[i];
        // add spaces between words
        const content = i === chunks.length - 1 ? word : `${word} `;
        yield { content };
      }
    };

    return generator();
  }

  /**
   * Generates vector embeddings for a given text or array of texts.
   */
  async embeddings(options) {
    if (!options || !options.text) {
      throw new Error("Invalid request: text is required.");
    }

    const inputTexts = Array.isArray(options.text) ? options.text : [options.text];
    const dimensions = 1536;

    const results = inputTexts.map((text) => {
      // Create a deterministic vector based on text length and character sum
      let sum = 0;
      for (let i = 0; i < text.length; i++) {
        sum += text.charCodeAt(i);
      }

      const vector = Array.from({ length: dimensions }, (_, i) => {
        const base = (i + sum) / (dimensions + sum);
        return Number(base.toFixed(6));
      });

      // Normalize vector to unit length
      const sumSquares = vector.reduce((acc, val) => acc + val * val, 0);
      const magnitude = Math.sqrt(sumSquares) || 1;
      return vector.map((val) => Number((val / magnitude).toFixed(6)));
    });

    const totalTokens = inputTexts.reduce((acc, text) => acc + text.split(/\s+/).length, 0);

    return {
      embeddings: results,
      usage: {
        totalTokens
      }
    };
  }

  /**
   * Checks the health and connectivity of the provider API.
   */
  async health() {
    return {
      status: "healthy",
      details: {
        latencyMs: 1,
        provider: "mock"
      }
    };
  }

  /**
   * Retrieves capabilities of the specified model.
   */
  async getModelCapabilities(model = "mock-model") {
    return {
      supportsStreaming: true,
      supportsEmbeddings: true,
      maxContextWindow: 8192
    };
  }
}
