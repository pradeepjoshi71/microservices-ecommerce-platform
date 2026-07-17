import express from "express";
import {
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  createRabbitMqHealthChecker
} from "@msep/shared";
import { config } from "./config.js";
import { handleNotificationMessage } from "./consumers/index.js";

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
    app.locals.healthChecks = {
      rabbitmq: createRabbitMqHealthChecker(rabbitMq)
    };

    await rabbitMq.consume({
      queue: "notification-service.events",
      bindings: [
        "user.created",
        "order.created",
        "order.payment_failed",
        "order.paid",
        "order.failed",
        "inventory.updated",
        "inventory.insufficient",
        "return.requested",
        "return.approved",
        "return.rejected",
        "return.completed"
      ],
      onMessage: async (payload, routingKey) => {
        handleNotificationMessage(payload, routingKey, recentNotifications, app.locals.logger);
      }
    });
  },
  onShutdown: async () => {
    await rabbitMq?.close();
  }
});
