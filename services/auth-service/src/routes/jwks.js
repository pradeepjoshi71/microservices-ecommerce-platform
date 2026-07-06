import express from "express";
import { getPublicJwks } from "../keys.js";

const router = express.Router();

/**
 * @api {get} /.well-known/jwks.json Get JSON Web Key Set (JWKS)
 * @apiDescription Exposes the public keys used to verify JWTs signed by the auth-service.
 */
router.get("/jwks.json", (_req, res) => {
  res.json({
    keys: getPublicJwks()
  });
});

export default router;
