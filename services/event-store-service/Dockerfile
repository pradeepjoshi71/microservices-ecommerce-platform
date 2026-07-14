FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/event-store-service/package.json services/event-store-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY scripts scripts
COPY services/event-store-service services/event-store-service

RUN chown -R node:node /app

USER node

CMD ["npm", "run", "start", "--workspace", "services/event-store-service"]
