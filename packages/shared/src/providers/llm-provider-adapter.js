/**
 * Abstract base class representing a provider-agnostic LLM Adapter interface.
 * Concrete adapters (e.g. Gemini, OpenAI, Mock, etc.) must extend this class
 * and implement all abstract methods.
 */
export class LLMProviderAdapter {
  constructor() {
    if (this.constructor === LLMProviderAdapter) {
      throw new TypeError("Cannot instantiate abstract class LLMProviderAdapter directly.");
    }
  }

  /**
   * Generates a non-streaming chat completion.
   * 
   * @param {object} options
   * @param {Array<{role: string, content: string}>} options.messages - conversation history
   * @param {string} [options.model] - model identifier
   * @param {number} [options.temperature] - sampling temperature
   * @param {number} [options.maxTokens] - maximum tokens to generate
   * @returns {Promise<{content: string, usage?: {promptTokens: number, completionTokens: number, totalTokens: number}}>} response object
   */
  async chat(options) {
    throw new Error("Method 'chat()' must be implemented.");
  }

  /**
   * Generates a streaming chat completion.
   * 
   * @param {object} options
   * @param {Array<{role: string, content: string}>} options.messages
   * @param {string} [options.model]
   * @param {number} [options.temperature]
   * @param {number} [options.maxTokens]
   * @returns {Promise<AsyncIterable<{content: string, usage?: {promptTokens: number, completionTokens: number, totalTokens: number}}>>} async iterable stream
   */
  async stream(options) {
    throw new Error("Method 'stream()' must be implemented.");
  }

  /**
   * Generates vector embeddings for a given text or array of texts.
   * 
   * @param {object} options
   * @param {string|string[]} options.text - text(s) to embed
   * @param {string} [options.model] - model identifier
   * @returns {Promise<{embeddings: number[][], usage?: {totalTokens: number}}>} array of embeddings
   */
  async embeddings(options) {
    throw new Error("Method 'embeddings()' must be implemented.");
  }

  /**
   * Checks the health and connectivity of the provider API.
   * 
   * @returns {Promise<{status: 'healthy'|'unhealthy', details?: any}>} status object
   */
  async health() {
    throw new Error("Method 'health()' must be implemented.");
  }

  /**
   * Retrieves capabilities of the provider / specified model.
   * 
   * @param {string} [model] - model identifier
   * @returns {Promise<{supportsStreaming: boolean, supportsEmbeddings: boolean, maxContextWindow: number}>} capability metadata
   */
  async getModelCapabilities(model) {
    throw new Error("Method 'getModelCapabilities()' must be implemented.");
  }
}
