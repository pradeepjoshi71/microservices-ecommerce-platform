import bcrypt from "bcryptjs";
import express from "express";
import {
  authenticateRequest,
  createPgPool,
  createRabbitMqClient,
  createServiceApp,
  initializeTelemetry,
  issueJwt,
  startHttpServer,
  withRequestContext,
  z
} from "@msep/shared";
import { config } from "./config.js";

await initializeTelemetry(config.SERVICE_NAME);

const app = createServiceApp({ serviceName: config.SERVICE_NAME });
const pool = createPgPool({ connectionString: config.DATABASE_URL });
const router = express.Router();
const authMiddleware = authenticateRequest(config.JWT_SECRET);
let rabbitMq;

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2)
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8)
});

router.post("/signup", async (req, res) => {
  const logger = withRequestContext(app.locals.logger);

  try {
    const payload = signupSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(payload.password, 10);
    const result = await pool.query(
      `
        INSERT INTO users (email, password_hash, full_name)
        VALUES ($1, $2, $3)
        RETURNING id, email, full_name, role, created_at
      `,
      [payload.email.toLowerCase(), passwordHash, payload.fullName]
    );

    const user = result.rows[0];
    const token = issueJwt(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        iss: config.JWT_ISSUER
      },
      config.JWT_SECRET
    );

    await rabbitMq.publish("user.created", {
      userId: user.id,
      email: user.email,
      fullName: user.full_name
    });

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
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
  try {
    const payload = loginSchema.parse(req.body);
    const result = await pool.query(
      `
        SELECT id, email, full_name, role, password_hash
        FROM users
        WHERE email = $1
      `,
      [payload.email.toLowerCase()]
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

    const token = issueJwt(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        iss: config.JWT_ISSUER
      },
      config.JWT_SECRET
    );

    res.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role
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
  try {
    const result = await pool.query(
      `
        SELECT id, email, full_name, role, created_at
        FROM users
        WHERE id = $1
      `,
      [req.user.sub]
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
        createdAt: user.created_at
      }
    });
  } catch (_error) {
    res.status(500).json({
      error: { message: "Unable to fetch user profile" }
    });
  }
});

app.use("/auth", router);

await startHttpServer({
  app,
  port: config.PORT,
  serviceName: config.SERVICE_NAME,
  onStartup: async () => {
    await pool.query("SELECT 1");
    rabbitMq = await createRabbitMqClient({
      url: config.RABBITMQ_URL,
      serviceName: config.SERVICE_NAME,
      logger: app.locals.logger
    });
  },
  onShutdown: async () => {
    await pool.end();
    await rabbitMq?.close();
  }
});
