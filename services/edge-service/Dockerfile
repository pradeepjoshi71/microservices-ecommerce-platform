FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY services/edge-service/package.json services/edge-service/package.json

RUN npm install --omit=dev --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY services/edge-service services/edge-service

RUN chown -R node:node /app

USER node

EXPOSE 8080

CMD ["npm", "run", "start", "--workspace", "services/edge-service"]
