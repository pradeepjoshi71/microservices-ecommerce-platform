#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../..");
const servicesDir = path.join(projectRoot, "services");

function scanDir(dir) {
  let files = [];
  const list = fs.readdirSync(dir);
  for (const item of list) {
    const fullPath = path.join(dir, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      files = files.concat(scanDir(fullPath));
    } else if (item.endsWith(".js") && !item.endsWith(".test.js")) {
      files.push(fullPath);
    }
  }
  return files;
}

const jsFiles = [];
if (fs.existsSync(servicesDir)) {
  const items = fs.readdirSync(servicesDir);
  for (const item of items) {
    const srcDir = path.join(servicesDir, item, "src");
    if (fs.existsSync(srcDir)) {
      jsFiles.push(...scanDir(srcDir));
    }
  }
}

console.log(`Scanning ${jsFiles.length} source files for outbox envelope compliance...`);

let failed = false;

for (const file of jsFiles) {
  const content = fs.readFileSync(file, "utf8");
  
  const matches = content.matchAll(/(?:outboxWriter|writer)\.write\s*\(\s*[^,]+,\s*\{([^}]+)\}/g);
  for (const match of matches) {
    const body = match[1];
    const hasAggregateId = body.includes("aggregateId");
    const hasEventType = body.includes("eventType");
    
    if (!hasAggregateId || !hasEventType) {
      const lines = content.slice(0, match.index).split("\n");
      const lineNum = lines.length;
      const relativePath = path.relative(projectRoot, file);
      
      console.error(`[COMPLIANCE ERROR] ${relativePath}:L${lineNum}`);
      console.error(`  Non-compliant outbox write detected. Missing aggregateId or eventType in parameters.`);
      console.error(`  Code snippet: "${match[0].trim().replace(/\s+/g, " ")}"`);
      failed = true;
    }
  }
}

if (failed) {
  console.error("Outbox envelope compliance check failed! All writes must specify aggregateId and eventType.");
  process.exit(1);
}

console.log("All outbox writes are compliant with envelope standards!");
process.exit(0);
