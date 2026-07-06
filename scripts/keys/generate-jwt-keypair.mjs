import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function generateKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 4096,
    publicKeyEncoding: {
      type: "spki",
      format: "pem"
    },
    privateKeyEncoding: {
      type: "pkcs8",
      format: "pem"
    }
  });
  return { publicKey, privateKey };
}

function main() {
  try {
    // Generate ISO date component (YYYY-MM-DD)
    const dateStr = new Date().toISOString().split("T")[0];
    // Generate 8-character random hex
    const randomHex = crypto.randomBytes(4).toString("hex");
    const kid = `${dateStr}-${randomHex}`;

    // Target directory: infra/keys/local/<kid>
    // We navigate to the project root relative to scripts/keys/
    const projectRoot = path.resolve(__dirname, "../..");
    const targetDir = path.join(projectRoot, "infra", "keys", "local", kid);

    // Never overwrite an existing kid directory
    if (fs.existsSync(targetDir)) {
      console.error(`Error: Target directory already exists: ${targetDir}`);
      process.exit(1);
    }

    // Generate keys
    const { publicKey, privateKey } = generateKeypair();

    // Create target directory recursively
    fs.mkdirSync(targetDir, { recursive: true });

    // Write keys
    const privateKeyPath = path.join(targetDir, "private.pem");
    const publicKeyPath = path.join(targetDir, "public.pem");

    fs.writeFileSync(privateKeyPath, privateKey, "utf8");
    fs.writeFileSync(publicKeyPath, publicKey, "utf8");

    console.log(`Generated RSA keypair successfully!`);
    console.log(`KID: ${kid}`);
    console.log(`Private Key: ${privateKeyPath}`);
    console.log(`Public Key: ${publicKeyPath}`);
  } catch (error) {
    console.error(`Error generating JWT keypair: ${error.message}`);
    process.exit(1);
  }
}

main();
