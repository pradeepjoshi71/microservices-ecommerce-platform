import jwt from "jsonwebtoken";
import { z } from "zod";

const tokenPayloadSchema = z.object({
  sub: z.string(),
  email: z.string().email(),
  role: z.string(),
  tenant_id: z.string().optional()
});

export function issueJwt(payload, secret, expiresIn = "8h") {
  return jwt.sign(payload, secret, { expiresIn });
}

export function authenticateRequest(secret) {
  return (req, res, next) => {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      res.status(401).json({
        error: { message: "Missing bearer token" }
      });
      return;
    }

    try {
      const decoded = jwt.verify(authorization.replace("Bearer ", ""), secret);
      req.user = tokenPayloadSchema.parse(decoded);
      next();
    } catch (_error) {
      res.status(401).json({
        error: { message: "Invalid or expired token" }
      });
    }
  };
}

export function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role !== role) {
      res.status(403).json({
        error: { message: `Role ${role} required` }
      });
      return;
    }

    next();
  };
}

export function requireInternalToken(token) {
  return (req, res, next) => {
    if (req.headers["x-internal-token"] !== token) {
      res.status(403).json({
        error: { message: "Missing valid internal service token" }
      });
      return;
    }

    next();
  };
}
