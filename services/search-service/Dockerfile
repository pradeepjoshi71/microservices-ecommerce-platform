FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY services/search-service/package.json ./services/search-service/

RUN npm install --workspace=services/search-service --include-workspace-root

COPY services/search-service/ ./services/search-service/

WORKDIR /app/services/search-service
CMD ["node", "src/app.js"]
