FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY services/ai-gateway/package.json ./services/ai-gateway/

RUN npm install --workspace=services/ai-gateway --include-workspace-root

COPY services/ai-gateway/ ./services/ai-gateway/

WORKDIR /app/services/ai-gateway
CMD ["node", "src/app.js"]
