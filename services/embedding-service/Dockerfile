FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY services/embedding-service/package.json ./services/embedding-service/

RUN npm install --workspace=services/embedding-service --include-workspace-root

COPY services/embedding-service/ ./services/embedding-service/

WORKDIR /app/services/embedding-service
CMD ["node", "src/app.js"]
