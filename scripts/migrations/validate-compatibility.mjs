import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");

const servicesDir = path.join(projectRoot, "services");

const rules = [
  {
    pattern: /DROP\s+TABLE/i,
    message: "DROP TABLE is forbidden (violates backward-compatibility)"
  },
  {
    pattern: /DROP\s+COLUMN/i,
    message: "DROP COLUMN is forbidden (violates backward-compatibility)"
  },
  {
    pattern: /ALTER\s+TABLE\s+\w+\s+DROP/i,
    message: "ALTER TABLE ... DROP is forbidden (violates backward-compatibility)"
  },
  {
    pattern: /RENAME\s+COLUMN/i,
    message: "RENAME COLUMN is forbidden (violates backward-compatibility)"
  },
  {
    pattern: /RENAME\s+TO/i,
    message: "RENAME TO is forbidden (violates backward-compatibility)"
  },
  {
    pattern: /ADD\s+(?:COLUMN\s+)?\w+\s+[\w\(\)]+\s+NOT\s+NULL(?!\s+DEFAULT)/i,
    message: "Adding a NOT NULL column without a DEFAULT constraint is forbidden"
  }
];

function getSqlFiles(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  for (const file of list) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      results = results.concat(getSqlFiles(fullPath));
    } else if (file.endsWith(".sql")) {
      results.push(fullPath);
    }
  }
  return results;
}

const sqlFiles = [];
if (fs.existsSync(servicesDir)) {
  const items = fs.readdirSync(servicesDir);
  for (const item of items) {
    const itemPath = path.join(servicesDir, item);
    if (fs.statSync(itemPath).isDirectory()) {
      const migrationsPaths = [
        path.join(itemPath, "migrations"),
        path.join(itemPath, "src/db/migrations")
      ];
      for (const mPath of migrationsPaths) {
        if (fs.existsSync(mPath)) {
          sqlFiles.push(...getSqlFiles(mPath));
        }
      }
    }
  }
}

console.log(`Found ${sqlFiles.length} migration files to analyze...`);

let failed = false;

for (const file of sqlFiles) {
  const content = fs.readFileSync(file, "utf8");
  const lines = content.split("\n");

  for (const rule of rules) {
    if (rule.pattern.test(content)) {
      let lineNum = 1;
      for (let i = 0; i < lines.length; i++) {
        if (rule.pattern.test(lines[i])) {
          lineNum = i + 1;
          break;
        }
      }

      const relativePath = path.relative(projectRoot, file);
      console.error(`[COMPATIBILITY ERROR] ${relativePath}:L${lineNum}`);
      console.error(`  Reason: ${rule.message}`);
      console.error(`  Matching line: "${lines[lineNum - 1].trim()}"`);
      failed = true;
    }
  }
}

if (failed) {
  console.error("Migration compatibility check failed! Review errors above.");
  process.exit(1);
}

console.log("All migration files are backward-compatible!");
process.exit(0);
