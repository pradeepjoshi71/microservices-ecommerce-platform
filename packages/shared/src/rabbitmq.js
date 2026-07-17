import amqp from "amqplib";
import { getCorrelationId } from "./correlation.js";
import { createClient } from "redis";
import { activeConnections } from "./health.js";

const EXCHANGE = "commerce.events";

function matchRoutingKey(routingKey, bindingPattern) {
  if (routingKey === bindingPattern) return true;
  const regexPattern = "^" + bindingPattern.split('.').map(part => {
    if (part === '*') return '[^.]+';
    if (part === '#') return '.*';
    return part.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
  }).join('\\.') + "$";
  return new RegExp(regexPattern).test(routingKey);
}

export async function createRabbitMqClient({ url, serviceName, logger }) {
  const scopedLogger =
    logger || {
      info: () => {},
      error: () => {}
    };

  try {
    const connection = await amqp.connect(url);
    const channel = await connection.createChannel();

    await channel.assertExchange(EXCHANGE, "topic", { durable: true });

    const client = {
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
    activeConnections.rabbitmq.push(client);
    return client;
  } catch (err) {
    if (scopedLogger?.error) {
      scopedLogger.error({
        event: "rabbitmq.connection.failed",
        message: err.message,
        detail: "Falling back to Redis-based mock message broker"
      });
    }

    const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
    const redisClient = createClient({ url: redisUrl });
    await redisClient.connect();

    let closed = false;

    const client = {
      async publish(routingKey, payload, headers = {}) {
        if (closed) return;
        const msgStr = JSON.stringify({
          payload,
          routingKey,
          headers: {
            serviceName,
            correlationId: getCorrelationId(),
            ...headers
          }
        });

        const queues = await redisClient.sMembers("rabbitmq:queues");
        for (const queue of queues) {
          const bindings = await redisClient.sMembers(`rabbitmq:queue:${queue}:bindings`);
          let isMatched = false;
          for (const binding of bindings) {
            if (matchRoutingKey(routingKey, binding)) {
              isMatched = true;
              break;
            }
          }
          if (isMatched) {
            await redisClient.rPush(`rabbitmq:queue:${queue}:messages`, msgStr);
          }
        }

        if (scopedLogger?.info) {
          scopedLogger.info({
            event: "redis_broker.published",
            routingKey
          });
        }
      },

      async consume({ queue, bindings, onMessage, prefetch = 5 }) {
        if (closed) return;
        await redisClient.sAdd("rabbitmq:queues", queue);
        for (const binding of bindings) {
          await redisClient.sAdd(`rabbitmq:queue:${queue}:bindings`, binding);
        }

        (async () => {
          while (!closed) {
            try {
              const data = await redisClient.lPop(`rabbitmq:queue:${queue}:messages`);
              if (data) {
                const { payload, routingKey, headers } = JSON.parse(data);
                await onMessage(payload, routingKey, headers);
              } else {
                await new Promise(resolve => setTimeout(resolve, 100));
              }
            } catch (error) {
              if (!closed && scopedLogger?.error) {
                scopedLogger.error({
                  event: "redis_broker.consume.error",
                  queue,
                  message: error.message
                });
              }
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
          }
        })();
      },

      async close() {
        closed = true;
        await redisClient.disconnect();
      }
    };
    activeConnections.rabbitmq.push(client);
    return client;
  }
}
