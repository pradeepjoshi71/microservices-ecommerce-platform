FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY services/returns-service/package.json ./services/returns-service/

RUN npm install --workspace=services/returns-service --include-workspace-root

COPY services/returns-service/ ./services/returns-service/

WORKDIR /app/services/returns-service
CMD ["node", "src/server.js"]
