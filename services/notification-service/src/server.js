import express from "express";
import {
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  startHttpServer
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const router = express.Router();
const recentNotifications = [];
let rabbitMq;

router.get("/recent", (_req, res) => {
  res.json({
    notifications: recentNotifications
  });
});

app.use("/notifications", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });

    await rabbitMq.consume({
      queue: "notification-service.events",
      bindings: [
        "user.created",
        "order.created",
        "order.payment_failed",
        "inventory.updated",
        "inventory.insufficient"
      ],
      onMessage: async (payload, routingKey) => {
        recentNotifications.unshift({
          routingKey,
          payload,
          deliveredAt: new Date().toISOString(),
          channel: "email+sms"
        });

        if (recentNotifications.length > 20) {
          recentNotifications.pop();
        }
      }
    });
  },
  onShutdown: async () => {
    await rabbitMq?.close();
  }
});
