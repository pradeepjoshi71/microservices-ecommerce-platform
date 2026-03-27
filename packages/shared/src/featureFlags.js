import { initialize } from "unleash-client";

function createFallbackClient() {
  return {
    async isEnabled(_flagName, _context = {}, fallback = false) {
      return fallback;
    },
    async close() {}
  };
}

export async function createFeatureFlagClient({
  serviceName,
  url,
  appName = serviceName,
  instanceId = serviceName,
  apiToken,
  logger
}) {
  if (!url) {
    return createFallbackClient();
  }

  try {
    const client = initialize({
      url,
      appName,
      instanceId,
      refreshInterval: 15_000,
      disableMetrics: true,
      customHeaders: apiToken
        ? {
            Authorization: apiToken
          }
        : undefined
    });

    await Promise.race([
      new Promise((resolve) => client.once("ready", resolve)),
      new Promise((resolve) => setTimeout(resolve, 5_000))
    ]);

    return {
      async isEnabled(flagName, context = {}, fallback = false) {
        try {
          return client.isEnabled(flagName, {
            appName,
            environment: process.env.NODE_ENV || "development",
            ...context
          }, fallback);
        } catch (error) {
          logger?.error?.({
            event: "feature-flags.evaluate.failed",
            flagName,
            message: error.message
          });
          return fallback;
        }
      },
      async close() {
        client.destroy();
      }
    };
  } catch (error) {
    logger?.error?.({
      event: "feature-flags.initialize.failed",
      message: error.message
    });
    return createFallbackClient();
  }
}
