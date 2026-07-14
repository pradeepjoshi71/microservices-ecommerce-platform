FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/category-service/package.json services/category-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/category-service services/category-service

RUN chown -R node:node /app

USER node

EXPOSE 4011

CMD ["sh", "-c", "node /app/scripts/migrations/run-service.mjs /app/services/category-service/migrations \"$DATABASE_URL\" && npm run start --workspace services/category-service"]
