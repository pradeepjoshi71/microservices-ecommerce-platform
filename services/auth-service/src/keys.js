import fs from "node:fs";
import crypto from "node:crypto";
import * as jose from "jose";

/**
 * @file keys.js
 * @description Handles loading of RSA public/private keypair from environment-mounted paths,
 * or dynamically generates a keypair if none are provided. Exports keys for signing and JWKS.
 */

const privateKeyPath = process.env.AUTH_PRIVATE_KEY_PATH;
const publicKeyPath = process.env.AUTH_PUBLIC_KEY_PATH;
const kid = process.env.AUTH_KEY_ID || `local-key-${Date.now()}`;

let privateKeyPem;
let publicKeyPem;

if (privateKeyPath && publicKeyPath && fs.existsSync(privateKeyPath) && fs.existsSync(publicKeyPath)) {
  try {
    privateKeyPem = fs.readFileSync(privateKeyPath, "utf8");
    publicKeyPem = fs.readFileSync(publicKeyPath, "utf8");
  } catch (error) {
    console.error(`Failed to load keys from paths: ${error.message}`);
    process.exit(1);
  }
} else {
  // Dynamically generate a keypair for local fallback/testing
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: {
      type: "spki",
      format: "pem"
    },
    privateKeyEncoding: {
      type: "pkcs8",
      format: "pem"
    }
  });
  privateKeyPem = privateKey;
  publicKeyPem = publicKey;
}

// Import key objects using jose
let signingKey;
let jwk;

try {
  signingKey = crypto.createPrivateKey(privateKeyPem);
  const cryptoPubKey = crypto.createPublicKey(publicKeyPem);
  
  // We use jose here for exporting to JWK.
  // Choice justification: We chose 'jose' over 'pem-jwk' because 'jose' is the modern,
  // zero-dependency standard-compliant library for Web Cryptography, JOSE, and JWT operations,
  // whereas 'pem-jwk' is a legacy package that has not been actively maintained.
  const tempKeyObj = await jose.importSPKI(publicKeyPem, "RS256");
  const baseJwk = await jose.exportJWK(tempKeyObj);
  
  jwk = {
    ...baseJwk,
    kid,
    alg: "RS256",
    use: "sig"
  };
} catch (error) {
  console.error(`Failed to parse cryptographic keys: ${error.message}`);
  process.exit(1);
}

/**
 * Returns the private key object for signing JWTs.
 * @returns {crypto.KeyObject} Private signing key.
 */
export function getSigningKey() {
  return signingKey;
}

/**
 * Returns the JWKS-formatted public key array.
 * @returns {Array<Object>} Public keys array.
 */
export function getPublicJwks() {
  return [jwk];
}

/**
 * Returns the key ID.
 * @returns {string} Key ID.
 */
export function getKid() {
  return kid;
}
