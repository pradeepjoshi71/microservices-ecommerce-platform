import amqp from "amqplib";
import { getCorrelationId } from "./correlation.js";

const EXCHANGE = "commerce.events";

export async function createRabbitMqClient({ url, serviceName, logger }) {
  const connection = await amqp.connect(url);
  const channel = await connection.createChannel();

  await channel.assertExchange(EXCHANGE, "topic", { durable: true });

  const scopedLogger =
    logger || {
      info: () => {},
      error: () => {}
    };

  return {
    async publish(routingKey, payload, headers = {}) {
      channel.publish(
        EXCHANGE,
        routingKey,
        Buffer.from(JSON.stringify(payload)),
        {
          persistent: true,
          contentType: "application/json",
          headers: {
            serviceName,
            correlationId: getCorrelationId(),
            ...headers
          }
        }
      );

      if (scopedLogger?.info) {
        scopedLogger.info({
          event: "rabbitmq.published",
          routingKey
        });
      }
    },

    async consume({ queue, bindings, onMessage, prefetch = 5 }) {
      await channel.assertQueue(queue, { durable: true });
      await channel.prefetch(prefetch);

      for (const binding of bindings) {
        await channel.bindQueue(queue, EXCHANGE, binding);
      }

      await channel.consume(queue, async (message) => {
        if (!message) {
          return;
        }

        try {
          const payload = JSON.parse(message.content.toString("utf8"));
          await onMessage(payload, message.fields.routingKey, message.properties.headers || {});
          channel.ack(message);
        } catch (error) {
          if (scopedLogger?.error) {
            scopedLogger.error({
              event: "rabbitmq.consumer.failed",
              queue,
              message: error.message
            });
          }
          channel.nack(message, false, false);
        }
      });
    },

    async close() {
      await channel.close();
      await connection.close();
    }
  };
}
