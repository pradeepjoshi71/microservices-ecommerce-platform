FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/auth-service/package.json services/auth-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/auth-service services/auth-service

RUN chown -R node:node /app

USER node

EXPOSE 4001

CMD ["sh", "-c", "node /app/scripts/migrations/run-service.mjs /app/services/auth-service/migrations \"$DATABASE_URL\" && npm run start --workspace services/auth-service"]
