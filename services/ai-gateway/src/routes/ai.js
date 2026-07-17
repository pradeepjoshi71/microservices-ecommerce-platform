import express from "express";
import { z, createServiceClient } from "@msep/shared";

const chatSchema = z.object({
  message: z.string().min(1, "Message is required")
});

const summarizeSchema = z.object({
  text: z.string().min(5, "Text to summarize is too short")
});

const recommendSchema = z.object({
  productId: z.string().uuid("Invalid product ID format")
});

const embeddingClient = createServiceClient({
  baseURL: process.env.EMBEDDING_SERVICE_URL || "http://embedding-service:4025"
});

export function createAiRouter() {
  const router = express.Router();

  /**
   * POST /ai/chat
   * Chat endpoint for AI customer assistant.
   */
  router.post("/chat", async (req, res) => {
    try {
      const payload = chatSchema.parse(req.body);
      res.json({
        response: `I received your message: "${payload.message}". How can I help you with your order today?`,
        usage: {
          tokens: 15,
          cost: 0.0003
        }
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: "AI chat service failed" } });
    }
  });

  /**
   * POST /ai/summarize
   * Summarizes long text (reviews, product descriptions, etc.)
   */
  router.post("/summarize", async (req, res) => {
    try {
      const payload = summarizeSchema.parse(req.body);
      res.json({
        summary: `Summary of the provided text: "${payload.text.substring(0, 30)}..."`,
        usage: {
          tokens: 28,
          cost: 0.00056
        }
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: "AI summarization failed" } });
    }
  });

  /**
   * POST /ai/recommend
   * Recommends items based on product context.
   */
  router.post("/recommend", async (req, res) => {
    try {
      const payload = recommendSchema.parse(req.body);
      res.json({
        productId: payload.productId,
        recommendations: [
          "00000000-0000-0000-0000-000000000001",
          "00000000-0000-0000-0000-000000000002"
        ],
        usage: {
          tokens: 42,
          cost: 0.00084
        }
      });
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(500).json({ error: { message: "AI recommendations failed" } });
    }
  });

  /**
   * POST /ai/embeddings
   * Generates text embeddings by proxying to embedding-service.
   */
  router.post("/embeddings", async (req, res) => {
    try {
      const payload = z.object({ text: z.string().min(1, "Text is required") }).parse(req.body);
      const serviceRes = await embeddingClient.post("/embeddings", payload, {
        headers: { "x-internal-token": process.env.INTERNAL_SERVICE_TOKEN || "internal-shared-token" }
      });
      res.json(serviceRes.data);
    } catch (error) {
      if (error.name === "ZodError") {
        res.status(400).json({ error: { message: error.errors[0].message } });
        return;
      }
      res.status(error.response?.status || 500).json({
        error: { message: error.response?.data?.error?.message || "Embedding generation failed" }
      });
    }
  });

  return router;
}

