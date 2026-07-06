import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as jose from "jose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolve default key dir
const projectRoot = path.resolve(__dirname, "../../../..");
const defaultKeysParentDir = path.join(projectRoot, "infra", "keys", "local");

let privateKeyPath = process.env.JWT_PRIVATE_KEY_PATH;
let kid;

if (!privateKeyPath) {
  if (fs.existsSync(defaultKeysParentDir)) {
    const entries = fs.readdirSync(defaultKeysParentDir, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name)
      .sort((a, b) => b.localeCompare(a)); // Sort descending to get latest (alphabetic sort puts latest date first)

    if (entries.length > 0) {
      const latestKid = entries[0];
      privateKeyPath = path.join(defaultKeysParentDir, latestKid, "private.pem");
      kid = latestKid;
    }
  }
} else {
  // Extract kid from the path if possible
  const normalizedPath = path.normalize(privateKeyPath);
  const parts = normalizedPath.split(path.sep);
  // The directory name containing private.pem is parts[parts.length - 2]
  if (parts.length >= 2) {
    kid = parts[parts.length - 2];
  } else {
    kid = "custom-kid";
  }
}

if (!privateKeyPath) {
  console.error("Error: JWT_PRIVATE_KEY_PATH is not set and no keys were found in default path: " + defaultKeysParentDir);
  process.exit(1);
}

if (!fs.existsSync(privateKeyPath)) {
  console.error(`Error: JWT private key file not found at path: ${privateKeyPath}`);
  process.exit(1);
}

const publicKeyPath = path.join(path.dirname(privateKeyPath), "public.pem");
if (!fs.existsSync(publicKeyPath)) {
  console.error(`Error: JWT public key file not found at path: ${publicKeyPath}`);
  process.exit(1);
}

let privateKey;
let publicKeyJwk;

export async function initKeys() {
  try {
    const privateKeyPem = fs.readFileSync(privateKeyPath, "utf8");
    const publicKeyPem = fs.readFileSync(publicKeyPath, "utf8");

    privateKey = await jose.importPKCS8(privateKeyPem, "RS256");
    const pubKeyObj = await jose.importSPKI(publicKeyPem, "RS256");
    const jwk = await jose.exportJWK(pubKeyObj);
    
    publicKeyJwk = {
      ...jwk,
      kid,
      alg: "RS256",
      use: "sig"
    };
  } catch (error) {
    console.error(`Error loading/parsing JWT keys: ${error.message}`);
    process.exit(1);
  }
}

export function getPrivateKey() {
  if (!privateKey) throw new Error("Keys not initialized");
  return privateKey;
}

export function getPublicKeyJwk() {
  if (!publicKeyJwk) throw new Error("Keys not initialized");
  return publicKeyJwk;
}

export function getKid() {
  return kid;
}
