import express from "express";
import {
  createServiceApp,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { MockPaymentProvider } from "./providers/mock.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const router = express.Router();
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);
const paymentProvider = new MockPaymentProvider();

const authorizeSchema = z.object({
  orderId: z.string().uuid().optional(),
  userId: z.string().uuid(),
  amount: z.coerce.number().positive(),
  currency: z.string().default("INR"),
  paymentMethod: z.string().default("upi"),
  forceResult: z.enum(["success", "failure"]).optional(),
  idempotencyKey: z.string().optional()
});

router.post("/authorize", internalMiddleware, async (req, res) => {
  try {
    const payload = authorizeSchema.parse(req.body);
    const response = await paymentProvider.authorize(payload);
    const statusCode = response.status === "approved" ? 200 : 402;

    res.status(statusCode).json({
      payment: response
    });
  } catch (error) {
    res.status(400).json({
      error: { message: error.message }
    });
  }
});

const actionSchema = z.object({
  paymentId: z.string(),
  forceResult: z.string().optional(),
  idempotencyKey: z.string().optional()
});

router.post("/capture", internalMiddleware, async (req, res) => {
  try {
    const payload = actionSchema.parse(req.body);
    const response = await paymentProvider.capture(payload.paymentId, {
      idempotencyKey: payload.idempotencyKey,
      forceResult: payload.forceResult
    });
    const statusCode = response.status === "captured" ? 200 : (response.status === "pending_verification" ? 202 : 400);

    res.status(statusCode).json({
      payment: response
    });
  } catch (error) {
    res.status(400).json({
      error: { message: error.message }
    });
  }
});

router.post("/void", internalMiddleware, async (req, res) => {
  try {
    const payload = actionSchema.parse(req.body);
    const response = await paymentProvider.void(payload.paymentId, {
      idempotencyKey: payload.idempotencyKey,
      forceResult: payload.forceResult
    });
    const statusCode = response.status === "voided" ? 200 : 400;

    res.status(statusCode).json({
      payment: response
    });
  } catch (error) {
    res.status(400).json({
      error: { message: error.message }
    });
  }
});

router.post("/refund", internalMiddleware, async (req, res) => {
  try {
    const payload = actionSchema.parse(req.body);
    const response = await paymentProvider.refund(payload.paymentId, {
      idempotencyKey: payload.idempotencyKey,
      forceResult: payload.forceResult
    });

    const statusCode =
      response.status === "refunded" ? 200
      : response.status === "pending_verification" ? 202
      : 400;

    res.status(statusCode).json({
      payment: response
    });
  } catch (error) {
    res.status(400).json({
      error: { message: error.message }
    });
  }
});

app.use("/payments", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME
});
