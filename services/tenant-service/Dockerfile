FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/tenant-service/package.json services/tenant-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/tenant-service services/tenant-service

RUN chown -R node:node /app

USER node

EXPOSE 4008

CMD ["sh", "-c", "node /app/scripts/migrations/run-service.mjs /app/services/tenant-service/src/db/migrations \"$DATABASE_URL\" && npm run start --workspace services/tenant-service"]
