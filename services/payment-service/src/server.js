import express from "express";
import {
  createServiceApp,
  initializeTelemetry,
  requireInternalToken,
  startHttpServer,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { authorizePayment } from "./payment.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const router = express.Router();
const internalMiddleware = requireInternalToken(config.INTERNAL_SERVICE_TOKEN);

const authorizeSchema = z.object({
  orderId: z.string().uuid().optional(),
  userId: z.string().uuid(),
  amount: z.coerce.number().positive(),
  currency: z.string().default("INR"),
  paymentMethod: z.string().default("upi"),
  forceResult: z.enum(["success", "failure"]).optional()
});

router.post("/authorize", internalMiddleware, async (req, res) => {
  try {
    const payload = authorizeSchema.parse(req.body);
    const response = authorizePayment(payload);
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

app.use("/payments", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME
});
