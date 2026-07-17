import bcrypt from "bcryptjs";
import express from "express";
import {
  createPgPool,
  createRabbitMqClient,
  createRedisConnection,
  createServiceApp,
  createServiceClient,
  initializeTelemetry,
  startHttpServer,
  tenantContextMiddleware,
  withRequestContext,
  createPgHealthChecker,
  createRedisHealthChecker,
  createRabbitMqHealthChecker,
  z
} from "@msep/shared";
import { config } from "./config.js";
import jwksRouter from "./routes/jwks.js";
import { issueJwt } from "./lib/jwt.js";
import { verifyJwt, initTokenService, revokeToken, isTokenRevoked } from "./services/token.service.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
app.use(tenantContextMiddleware);
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();

const auditClient = createServiceClient({ baseURL: process.env.AUDIT_SERVICE_URL || "http://localhost:4009" });

async function emitAuditEvent({ tenantId, eventType, action, actorId, actorEmail, status, payload }) {
  try {
    await auditClient.post("/audit/events", {
      tenantId,
      eventType,
      action,
      actorId,
      actorEmail,
      status,
      payload
    });
  } catch (error) {
    app.locals.logger.error({
      event: "audit.emission.failed",
      eventType,
      message: error.message
    });
  }
}

const tokenPayloadSchema = z.object({
  sub: z.string(),
  email: z.string().email(),
  role: z.string(),
  tenant_id: z.string().optional(),
  jti: z.string().optional(),
  exp: z.number().optional()
});

const authMiddleware = async (req, res, next) => {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({
      error: { message: "Missing bearer token" }
    });
    return;
  }

  try {
    const token = authorization.replace("Bearer ", "");
    const decoded = await verifyJwt(token);
    req.user = tokenPayloadSchema.parse(decoded);
    next();
  } catch (_error) {
    res.status(401).json({
      error: { message: "Invalid or expired token" }
    });
  }
};

let rabbitMq;
let redis;

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2),
  tenantId: z.string().uuid().optional()
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8)
});

router.post("/signup", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);

  try {
    const payload = signupSchema.parse(req.body);
    const tenantId = req.tenantId || payload.tenantId || "00000000-0000-0000-0000-000000000000";
    const passwordHash = await bcrypt.hash(payload.password, 10);
    const result = await pool.query(
      `
        INSERT INTO users (email, password_hash, full_name, tenant_id)
        VALUES ($1, $2, $3, $4)
        RETURNING id, email, full_name, role, tenant_id, created_at
      `,
      [payload.email.toLowerCase(), passwordHash, payload.fullName, tenantId]
    );

    const user = result.rows[0];
    const token = await issueJwt(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        tenant_id: user.tenant_id,
        iss: config.JWT_ISSUER
      },
      config.JWT_SECRET
    );

    await rabbitMq.publish("user.created", {
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      tenantId: user.tenant_id
    });

    await emitAuditEvent({
      tenantId: user.tenant_id,
      eventType: "user.signup",
      action: "signup",
      actorId: user.id,
      actorEmail: user.email,
      status: "success",
      payload: { email: user.email, fullName: user.full_name }
    });

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        tenantId: user.tenant_id,
        createdAt: user.created_at
      },
      token
    });
  } catch (error) {
    logger.error({
      event: "auth.signup.failed",
      message: error.message
    });

    if (error.code === "23505") {
      res.status(409).json({
        error: { message: "User already exists" }
      });
      return;
    }

    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to sign up user" }
    });
  }
});

router.post("/login", async (req, res) => {
  const tenantId = req.tenantId || "00000000-0000-0000-0000-000000000000";
  try {
    const payload = loginSchema.parse(req.body);
    const result = await pool.query(
      `
        SELECT id, email, full_name, role, password_hash, tenant_id
        FROM users
        WHERE email = $1 AND tenant_id = $2
      `,
      [payload.email.toLowerCase(), tenantId]
    );

    const user = result.rows[0];

    if (!user) {
      res.status(401).json({
        error: { message: "Invalid credentials" }
      });
      return;
    }

    const passwordMatches = await bcrypt.compare(payload.password, user.password_hash);

    if (!passwordMatches) {
      res.status(401).json({
        error: { message: "Invalid credentials" }
      });
      return;
    }

    const token = await issueJwt(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        tenant_id: user.tenant_id,
        iss: config.JWT_ISSUER
      },
      config.JWT_SECRET
    );

    await emitAuditEvent({
      tenantId: user.tenant_id,
      eventType: "user.login",
      action: "login",
      actorId: user.id,
      actorEmail: user.email,
      status: "success"
    });

    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        tenantId: user.tenant_id
      },
      token
    });
  } catch (error) {
    if (error.name === "ZodError") {
      res.status(400).json({
        error: { message: error.errors.map((item) => item.message).join(", ") }
      });
      return;
    }

    res.status(500).json({
      error: { message: "Unable to log in user" }
    });
  }
});

router.get("/me", authMiddleware, async (req, res) => {
  const tenantId = req.tenantId || req.user.tenant_id || "00000000-0000-0000-0000-000000000000";
  try {
    const result = await pool.query(
      `
        SELECT id, email, full_name, role, tenant_id, created_at
        FROM users
        WHERE id = $1 AND tenant_id = $2
      `,
      [req.user.sub, tenantId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({
        error: { message: "User not found" }
      });
      return;
    }

    const user = result.rows[0];
    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        tenantId: user.tenant_id,
        createdAt: user.created_at
      }
    });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch user profile" }
    });
  }
});

router.post("/logout", authMiddleware, async (req, res, next) => {
  try {
    const tenantId = req.user.tenant_id || req.tenantId || "00000000-0000-0000-0000-000000000000";
    if (req.user.jti && req.user.exp) {
      await revokeToken(req.user.jti, new Date(req.user.exp * 1000));
      await emitAuditEvent({
        tenantId,
        eventType: "token.revoked",
        action: "revoke",
        actorId: req.user.sub,
        actorEmail: req.user.email,
        status: "success",
        payload: { jti: req.user.jti }
      });
    }
    await emitAuditEvent({
      tenantId,
      eventType: "user.logout",
      action: "logout",
      actorId: req.user.sub,
      actorEmail: req.user.email,
      status: "success"
    });
    res.status(200).json({ message: "Logged out successfully" });
  } catch (error) {
    next(error);
  }
});

app.get("/internal/tokens/:jti/revoked", async (req, res) => {
  try {
    const { jti } = req.params;
    const revoked = await isTokenRevoked(jti);
    res.json({ revoked });
  } catch (error) {
    res.status(500).json({ error: { message: error.message } });
  }
});

app.use("/.well-known", jwksRouter);
app.use("/auth/.well-known", jwksRouter);

app.use("/auth", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    redis = await createRedisConnection(config.REDIS_URL);
    initTokenService({ pool, redis });
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });
    app.locals.healthChecks = {
      db: createPgHealthChecker(pool),
      redis: createRedisHealthChecker(redis),
      rabbitmq: createRabbitMqHealthChecker(rabbitMq)
    };
  },
  onShutdown: async () => {
    await pool.end();
    await redis?.quit();
    await rabbitMq?.close();
  }
});
