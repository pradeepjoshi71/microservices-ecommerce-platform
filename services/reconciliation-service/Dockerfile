FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/reconciliation-service/package.json services/reconciliation-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/reconciliation-service services/reconciliation-service

RUN chown -R node:node /app

USER node

EXPOSE 4021

CMD ["sh", "-c", "node /app/scripts/migrations/run-service.mjs /app/services/reconciliation-service/src/db/migrations \"$DATABASE_URL\" && npm run start --workspace services/reconciliation-service"]
