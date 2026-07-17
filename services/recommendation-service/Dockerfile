FROM node:20-alpine AS base
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY services/recommendation-service/package.json ./services/recommendation-service/

RUN npm install --workspace=services/recommendation-service --include-workspace-root

COPY services/recommendation-service/ ./services/recommendation-service/

WORKDIR /app/services/recommendation-service
CMD ["node", "src/app.js"]
