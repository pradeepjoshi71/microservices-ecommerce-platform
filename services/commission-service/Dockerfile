FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/commission-service/package.json services/commission-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/commission-service services/commission-service

RUN chown -R node:node /app

USER node

EXPOSE 4017

CMD ["sh", "-c", "node /app/scripts/migrations/run-service.mjs /app/services/commission-service/migrations \"$DATABASE_URL\" && npm run start --workspace services/commission-service"]
