import express from "express";
import {
  createPgPool,
  createFeatureFlagClient,
  createRabbitMqClient,
  createRedisConnection,
  createServiceApp,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  createPgHealthChecker,
  createRedisHealthChecker,
  createRabbitMqHealthChecker,
  createOutboxWriter,
  z
} from "@msep/shared";
import { config } from "./config.js";
import { createProductSearchClient } from "./search.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const outboxWriter = createOutboxWriter(pool, "product");
const router = express.Router();
let redis;
let rabbitMq;
let featureFlags;
let productSearch;

const productSchema = z.object({
  sku: z.string().min(3),
  name: z.string().min(2),
  description: z.string().min(5),
  category: z.string().min(2),
  price: z.coerce.number().positive(),
  currency: z.string().default("INR"),
  imageUrl: z.string().url().optional(),
  mediaKey: z.string().min(3).optional(),
  tenantId: z.string().uuid().optional(),
  sellerId: z.string().uuid().optional()
});

const defaultProducts = [
  {
    sku: "IPHONE15-128-BLK",
    name: "iPhone 15 128GB",
    description: "Apple flagship smartphone with A16 Bionic and dynamic island.",
    category: "smartphones",
    price: 72999,
    currency: "INR",
    imageUrl:
      "https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?auto=format&fit=crop&w=1200&q=80"
  },
  {
    sku: "ONEPLUS12-256-GRN",
    name: "OnePlus 12 256GB",
    description: "High-performance Android device with fast charging and bright display.",
    category: "smartphones",
    price: 64999,
    currency: "INR",
    imageUrl:
      "https://images.unsplash.com/photo-1598327105666-5b89351aff97?auto=format&fit=crop&w=1200&q=80"
  },
  {
    sku: "SONY-WH1000XM5",
    name: "Sony WH-1000XM5",
    description: "Premium wireless noise cancelling headphones for hybrid work and travel.",
    category: "audio",
    price: 27990,
    currency: "INR",
    imageUrl:
      "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=1200&q=80"
  }
];

function assertAdminKey(req, res) {
  if (req.headers["x-admin-key"] !== config.PRODUCT_ADMIN_KEY) {
    res.status(403).json({
      error: { message: "Missing or invalid admin key" }
    });
    return false;
  }

  return true;
}

/**
 * If the request carries an x-seller-id header, enforce that the product's
 * seller_id matches. Returns false (and sends 403) on mismatch.
 * Returns true when the check passes or is not applicable.
 */
function assertSellerOwnership(req, res, productSellerId) {
  const requestSellerId = req.headers["x-seller-id"];
  if (!requestSellerId) return true; // No seller context — admin path, skip check
  if (productSellerId && productSellerId !== requestSellerId) {
    res.status(403).json({
      error: { message: "Seller can only manage their own products" }
    });
    return false;
  }
  return true;
}

async function invalidateCache() {
  const keys = await redis.keys("products:*");
  if (keys.length > 0) {
    await redis.del(keys);
  }
}

function createProductResponse(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    category: row.category,
    price: Number(row.price),
    currency: row.currency,
    imageUrl: row.image_url || row.imageUrl,
    status: row.status,
    tenantId: row.tenant_id || row.tenantId,
    sellerId: row.seller_id || row.sellerId,
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt
  };
}

function resolveImageUrl(payload) {
  if (payload.mediaKey && config.MEDIA_CDN_BASE_URL) {
    return `${config.MEDIA_CDN_BASE_URL.replace(/\/$/, "")}/${payload.mediaKey.replace(/^\/+/, "")}`;
  }

  return payload.imageUrl;
}

async function syncProductsToSearch(products) {
  if (!productSearch?.enabled || products.length === 0) {
    return;
  }

  for (const product of products) {
    try {
      await productSearch.indexProduct(product);
    } catch (error) {
      app.locals.logger.error({
        event: "search.index.sync.failed",
        productId: product.id,
        message: error.message
      });
    }
  }
}

async function bootstrapSearchIndex() {
  if (!productSearch?.enabled) {
    return;
  }

  await productSearch.ensureIndex();
  const result = await pool.query(
    `
      SELECT id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
      FROM products
      WHERE status = 'active'
    `
  );

  await syncProductsToSearch(result.rows.map(createProductResponse));
}

router.get("/", async (req, res) => {
  const { category, search } = req.query;
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  const cacheKey = `products:${tenantId}:${category || "all"}:${search || "all"}`;

  try {
    const cached = await redis.get(cacheKey);

    if (cached) {
      res.json(JSON.parse(cached));
      return;
    }

    const searchV2Enabled = await featureFlags.isEnabled(
      "product-search-v2",
      {
        properties: {
          category: category || "all"
        }
      },
      config.FEATURE_PRODUCT_SEARCH_V2
    );

    if (search && config.SEARCH_BACKEND === "opensearch" && searchV2Enabled && productSearch?.enabled) {
      try {
        const response = {
          source: "opensearch",
          products: await productSearch.searchProducts({
            searchTerm: search,
            category,
            tenantId
          })
        };

        await redis.set(cacheKey, JSON.stringify(response), { EX: 60 });
        res.json(response);
        return;
      } catch (error) {
        app.locals.logger.error({
          event: "search.query.failed",
          backend: "opensearch",
          message: error.message
        });
      }
    }

    const clauses = ["status = 'active'", "tenant_id = $1"];
    const values = [tenantId];

    if (category) {
      values.push(category);
      clauses.push(`category = $${values.length}`);
    }

    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(name ILIKE $${values.length} OR description ILIKE $${values.length})`);
    }

    const result = await pool.query(
      `
        SELECT id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
        FROM products
        WHERE ${clauses.join(" AND ")}
        ORDER BY created_at DESC
      `,
      values
    );

    const response = {
      source: "postgres",
      products: result.rows.map(createProductResponse)
    };

    await redis.set(cacheKey, JSON.stringify(response), { EX: 60 });
    res.json(response);
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to list products" }
    });
  }
});

router.get("/:productId", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  try {
    const result = await pool.query(
      `
        SELECT id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
        FROM products
        WHERE id = $1 AND tenant_id = $2
      `,
      [req.params.productId, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({
        error: { message: "Product not found" }
      });
      return;
    }

    const row = result.rows[0];
    res.json({
      product: createProductResponse(row)
    });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch product" }
    });
  }
});

router.post("/admin/products", async (req, res) => {
  if (!assertAdminKey(req, res)) {
    return;
  }

  try {
    const payload = productSchema.parse(req.body);
    const tenantId = req.tenantId || payload.tenantId || "00000000-0000-0000-0000-000000000000";
    // Resolve seller_id: header takes precedence over body, allows admin to assign any seller
    const sellerId = req.headers["x-seller-id"] || payload.sellerId || null;

    // Authz: seller can only create products under their own seller_id
    if (!assertSellerOwnership(req, res, sellerId)) return;

    const imageUrl = resolveImageUrl(payload);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const result = await client.query(
        `
          INSERT INTO products (sku, name, description, category, price, currency, image_url, tenant_id, seller_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
        `,
        [
          payload.sku,
          payload.name,
          payload.description,
          payload.category,
          payload.price,
          payload.currency,
          imageUrl,
          tenantId,
          sellerId
        ]
      );

      const row = result.rows[0];
      const productRes = createProductResponse(row);

      // Write to transactional outbox
      await outboxWriter.write(client, {
        aggregateId: row.id,
        eventType: "product.created",
        payload: productRes,
        tenantId
      });

      await client.query("COMMIT");

      await invalidateCache();
      await syncProductsToSearch([productRes]);

      res.status(201).json({
        product: productRes
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    if (error.code === "23505") {
      res.status(409).json({
        error: { message: "Product SKU already exists" }
      });
      return;
    }

    withRequestContext(app.locals.logger).error({
      event: "product.create.failed",
      message: error.message
    });

    res.status(500).json({
      error: { message: "Unable to create product" }
    });
  }
});

router.post("/admin/products/seed", async (req, res) => {
  if (!assertAdminKey(req, res)) {
    return;
  }

  const products = Array.isArray(req.body?.products) ? req.body.products : defaultProducts;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = [];

    for (const item of products) {
      const payload = productSchema.parse(item);
      const tenantId = req.tenantId || payload.tenantId || "00000000-0000-0000-0000-000000000000";
      const sellerId = req.headers["x-seller-id"] || payload.sellerId || null;

      // Authz: seller can only seed products under their own seller_id
      if (!assertSellerOwnership(req, res, sellerId)) {
        await client.query("ROLLBACK");
        client.release();
        return;
      }

      const imageUrl = resolveImageUrl(payload);
      const result = await client.query(
        `
          INSERT INTO products (sku, name, description, category, price, currency, image_url, tenant_id, seller_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (sku) DO UPDATE
          SET name = EXCLUDED.name,
              description = EXCLUDED.description,
              category = EXCLUDED.category,
              price = EXCLUDED.price,
              currency = EXCLUDED.currency,
              image_url = EXCLUDED.image_url,
              tenant_id = EXCLUDED.tenant_id,
              seller_id = EXCLUDED.seller_id,
              updated_at = NOW()
          RETURNING id, sku, name, description, category, price, currency, image_url, status, tenant_id, seller_id, created_at, updated_at
        `,
        [
          payload.sku,
          payload.name,
          payload.description,
          payload.category,
          payload.price,
          payload.currency,
          imageUrl,
          tenantId,
          sellerId
        ]
      );

      const row = result.rows[0];
      const productRes = createProductResponse(row);

      const isUpdate = new Date(row.updated_at) - new Date(row.created_at) > 1000;
      await outboxWriter.write(client, {
        aggregateId: row.id,
        eventType: isUpdate ? "product.updated" : "product.created",
        payload: productRes,
        tenantId
      });

      inserted.push(row);
    }

    await client.query("COMMIT");

    await invalidateCache();
    await syncProductsToSearch(inserted.map(createProductResponse));
    res.json({
      products: inserted.map(createProductResponse)
    });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({
      error: { message: error.message || "Unable to seed products" }
    });
  } finally {
    client.release();
  }
});

app.use("/products", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    redis = await createRedisConnection(config.REDIS_URL);
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });
    featureFlags = await createFeatureFlagClient({
      serviceName: config.SERVICE_NAME,
      url: config.UNLEASH_URL,
      apiToken: config.UNLEASH_API_TOKEN,
      appName: config.UNLEASH_APP_NAME,
      instanceId: config.UNLEASH_INSTANCE_ID,
      logger: app.locals.logger
    });
    productSearch = createProductSearchClient({
      endpoint: config.OPENSEARCH_URL,
      indexName: config.OPENSEARCH_INDEX,
      username: config.OPENSEARCH_USERNAME,
      password: config.OPENSEARCH_PASSWORD,
      logger: app.locals.logger
    });
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool),
      redis: createRedisHealthChecker(redis),
      rabbitmq: createRabbitMqHealthChecker(rabbitMq)
    };
    await bootstrapSearchIndex();
  },
  onShutdown: async () => {
    await pool.end();
    await redis?.quit();
    await rabbitMq?.close();
    await featureFlags?.close();
  }
});
